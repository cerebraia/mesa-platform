import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase/server";
import { createServerClient as createSsrClient } from "@supabase/ssr";
import { processImage, type UploadType } from "@/lib/image-processing";

function svc() {
  return createSsrClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );
}

const MAX_BYTES = 5 * 1024 * 1024; // 5 MiB
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

// Magic byte signatures for image format validation.
// Checking only the declared MIME type is insufficient because a client can
// rename any file. We inspect the actual bytes to confirm the format.
function detectImageType(
  bytes: Uint8Array,
): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  // WebP: RIFF????WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

// Returns: { path: string } on success, { error: string } on failure.
export async function POST(request: NextRequest): Promise<NextResponse> {
  const supabase = await createServerClient();

  // Require authenticated owner — Storage RLS re-checks this, but we
  // validate here to return clear error messages before attempting upload.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Solicitud inválida." },
      { status: 400 },
    );
  }

  const file = formData.get("file");
  const restaurantId = formData.get("restaurant_id");
  const productId = formData.get("product_id");
  // type: "product" (default), "logo", "cover", or "seo_image"
  const uploadType = String(formData.get("type") ?? "product");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Falta el archivo." }, { status: 400 });
  }
  if (typeof restaurantId !== "string") {
    return NextResponse.json({ error: "Falta restaurant_id." }, { status: 400 });
  }
  if ((uploadType === "product" || uploadType === "product_thumb") && typeof productId !== "string") {
    return NextResponse.json({ error: "Falta product_id." }, { status: 400 });
  }
  if (!["product", "product_thumb", "logo", "cover", "seo_image"].includes(uploadType)) {
    return NextResponse.json({ error: "Tipo de upload no válido." }, { status: 400 });
  }

  // Size check
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "El archivo supera el límite de 5 MB." },
      { status: 400 },
    );
  }
  if (file.size === 0) {
    return NextResponse.json(
      { error: "El archivo está vacío." },
      { status: 400 },
    );
  }

  // MIME type check against allowlist
  if (!ALLOWED_TYPES.includes(file.type as (typeof ALLOWED_TYPES)[number])) {
    return NextResponse.json(
      { error: "Formato no permitido. Usa JPEG, PNG o WebP." },
      { status: 400 },
    );
  }

  // Magic-byte validation — reads first 12 bytes to detect real format.
  const buffer = await file.arrayBuffer();
  const header = new Uint8Array(buffer.slice(0, 12));
  const detectedType = detectImageType(header);
  if (!detectedType) {
    return NextResponse.json(
      { error: "El archivo no es una imagen válida (JPEG, PNG o WebP)." },
      { status: 400 },
    );
  }

  // Verify the caller is owner of the restaurant OR a platform_admin.
  const { data: adminRow } = await supabase
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!adminRow) {
    const { data: memberRow } = await supabase
      .from("restaurant_members")
      .select("role")
      .eq("restaurant_id", restaurantId)
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (memberRow?.role !== "owner") {
      return NextResponse.json(
        { error: "Solo los propietarios o administradores de plataforma pueden subir imágenes." },
        { status: 403 },
      );
    }
  }

  // Check image-per-product limit when uploading a product image (not logo/cover/seo).
  // Platform admins bypass this check to allow maintenance operations.
  if (!adminRow && uploadType === "product" && productId) {
    const svClient = svc();
    // Get plan limit via RPC
    const { data: imgLimitRaw } = await svClient
      .rpc("get_product_image_limit", { p_restaurant_id: restaurantId });
    const imgLimit = typeof imgLimitRaw === "number" ? imgLimitRaw : 5;

    // Count current images for this product
    const { count: imgCount } = await svClient
      .from("product_images")
      .select("*", { count: "exact", head: true })
      .eq("product_id", productId)
      .eq("restaurant_id", restaurantId);

    if (imgCount != null && imgCount >= imgLimit) {
      return NextResponse.json(
        {
          error: `Tu plan permite hasta ${imgLimit} foto${imgLimit === 1 ? "" : "s"} por producto. Este producto ya tiene ${imgCount}. Para añadir más, consulta un cambio de plan.`,
          hint: "IMAGE_LIMIT_REACHED",
        },
        { status: 409 },
      );
    }
  }

  // ── Process: resize + convert to WebP ───────────────────────────────────
  let processedBuffer: Buffer;
  let contentType: string;
  let ext: string;

  try {
    const result = await processImage(buffer, uploadType as UploadType);
    processedBuffer = result.buffer;
    contentType     = result.contentType;
    ext             = result.ext;
  } catch {
    // If sharp fails (e.g. corrupted file), reject early with a clear error.
    return NextResponse.json(
      { error: "No se pudo procesar la imagen. Verifica que el archivo no esté dañado." },
      { status: 400 },
    );
  }

  const uuid = crypto.randomUUID();

  let bucket: string;
  let storagePath: string;

  if (uploadType === "logo" || uploadType === "cover" || uploadType === "seo_image") {
    bucket = "restaurant-assets";
    storagePath = `${restaurantId}/${uploadType}/${uuid}.${ext}`;
  } else if (uploadType === "product_thumb") {
    bucket = "product-images";
    storagePath = `${restaurantId}/thumb-${productId}-${uuid}.${ext}`;
  } else {
    bucket = "product-images";
    storagePath = `${restaurantId}/${productId}-${uuid}.${ext}`;
  }

  // platform_admin is not a restaurant member, so Storage RLS (which checks
  // member_role = 'owner') would block them. Use service role for their uploads.
  const storageClient = adminRow ? svc() : supabase;
  const { error: uploadError } = await storageClient.storage
    .from(bucket)
    .upload(storagePath, processedBuffer, {
      contentType,
      upsert: false,
    });

  if (uploadError) {
    return NextResponse.json(
      { error: `Error al subir imagen: ${uploadError.message}` },
      { status: 500 },
    );
  }

  return NextResponse.json({ path: storagePath, bucket });
}
