# PAU 18K — Nueva carga de productos

Paquete de datos y fotos listo para adaptar al esquema real de Wa Catalog. No es una aplicación nueva ni un repositorio completo. No se ha ejecutado una importación en producción desde esta conversación.

## Contenido
- datos/productos.json: 16 modelos con sus variantes, opciones, descripción y campos pendientes.
- datos/productos.csv: vista resumida; los valores vacíos se dejan vacíos.
- datos/variantes.csv y JSON: precios completos por variante, moneda USD y centavos.
- imagenes_1080/: 20 fotos originales adaptadas al lienzo de 1080 x 1080, WebP sin pérdida.
- originales/: copias exactas de los 20 archivos del cliente.
- datos/imagenes_manifest.csv y JSON: relación foto/modelo, archivo fuente, medidas y SHA-256 del original.
- datos/fotos_sin_producto.json: dos fotos incluidas sin identificación ni precio.
- Indice_visual.jpg: comprobación visual numerada, no subir como imagen de producto.
- PROMPT_INTEGRACION.txt: instrucciones para Claude Code o Codex.

## Correspondencia según la secuencia recibida
Modelo 1: fotos 01, 02 y 03. Fotos 02/03 son referencias de tejido. Modelo 2: foto 04. Continúa en secuencia hasta modelo 16: foto 18. Fotos 19 y 20 quedan sin asignar porque no se proporcionó su ficha comercial.
Los nombres y SKU son internos propuestos. No son referencias de fabricante. La categoría queda vacía. No reutilizar asignaciones de la carga anterior.

## Imágenes: tratamiento solicitado
Conservar exactamente el contenido fotográfico del cliente: fondo, manos, tarjetas, textos y producto. Solo se ajustó tamaño proporcionalmente, sin recorte ni deformación, y se centró sobre un lienzo blanco de 1080 x 1080. No se ampliaron imágenes por encima de su resolución original. No se usó IA ni limpieza de fondo. No confundir con las recreaciones de entregas anteriores.
WebP de salida es sin pérdida respecto del lienzo resultante; el redimensionado sí remuestrea los originales grandes. Exportar en 1080 no añade detalle ausente. Los originales se mantienen intactos.

## Precios y campos vacíos
Modelo 14 no tiene precio. Referencias # no se convierten a mm. Unidad solo se fija como cada una cuando fue explícito (2 y 9); tallas y stock no se conocen. Nunca usar vacío como cero. No deducir conjuntos por cantidad de pulseras en la foto.
Las fotos contienen algunos precios/promociones previos: mandan los importes escritos por el usuario para esta carga. Se conservaron las fotos por instrucción expresa. Ejemplo: foto-18 contiene REF 180$; modelo 16 se transcribió a $240 según la lista nueva. No corregir gráficamente sin una instrucción posterior.
No asignar condiciones de garantía automáticamente a partir de textos visibles en tarjetas. Herrajes por encargo sujetos a disponibilidad y cotización, sin precio adicional inventado.

## Uso
Descomprime el ZIP en el proyecto de Wa Catalog, entrega PROMPT_INTEGRACION.txt a Claude Code o Codex y pídele seguirlo. Debe revisar la estructura real de base de datos y subir solo imagenes_1080/ usadas, no originales ni el índice. Mantener fotos 19/20 fuera de productos hasta recibir datos. Conservar identidad y configuración existentes de PAU 18K.
