# Tloque V18 · Rendimiento y lectura móvil

Auditoría del 30 de diciembre de 2026. Base de comparación en GitHub `cf0bcb0959433cadfdb7c7bb139daf159ed69ad2`.

## Peso de una entrada directa

La comparación usa compilaciones de producción con las mismas dependencias. Se suman una sola vez los archivos JavaScript y CSS de entrada, App, página y dependencias estáticas. Inicio y ficha incluyen cabecera, orbes y fondo. Se aplica gzip de nivel 9 por archivo. Quedan fuera HTML, datos de la API, fuentes, imágenes, descargas opcionales, 3D, audio y controles diferidos. Los hashes de compilación pueden alterar algunos bytes.

| Pantalla | Antes en B gzip | Ahora en B gzip | Reducción | Archivos antes y ahora | Límite en B gzip |
| --- | ---: | ---: | ---: | --- | ---: |
| Inicio | 437 985 | 309 133 | 29.4 % | 27 → 23 | 325 000 |
| Ficha | 463 572 | 375 623 | 19.0 % | 38 → 36 | 395 000 |
| Lector | 459 704 | 303 006 | 34.1 % | 26 → 16 | 320 000 |

El código común de arranque pasó de 254 476 a 254 720 B gzip. El ahorro se concentra en las rutas. El validador de manuscritos se carga al crear o editar. El lector conserva el cálculo narrativo sin importar los esquemas del editor. El panel de audio prepara el motor cuando la obra ofrece música y las preferencias lo permiten. La validación de recetas de prueba sigue activa en la fonoteca.

Los tiempos de red, pintura, consumo de batería y fluidez en hardware físico requieren mediciones en el dispositivo. El tamaño comprimido mide transferencia potencial. Con caché y según las acciones del lector, la transferencia real cambia.

## Interacción y estabilidad

- La primera visita al inicio tiene un máximo programado de 500 ms de presentación, frente a 1 420 ms. Al volver, abrir una ruta directa, reducir el movimiento o superar el plazo de carga, la presentación deja de añadir espera. La comprobación de sesión se conserva.
- Las partículas decorativas tienen un límite objetivo de 30 actualizaciones por segundo y se pausan con la pestaña oculta, intensidad cero o movimiento reducido. El carrusel evita reescribir estilos sin cambios. El buscador del orbe lee las páginas reales del catálogo.
- El texto del capítulo se memoriza y la barra se actualiza como máximo una vez por cuadro. El lector sin perfil narrativo omite la medición de párrafos. Los comentarios se solicitan al acercarse al final del capítulo. Las sugerencias del catálogo solo se activan cerca del final de la obra.
- El cálculo de atención para una columna ordenada pasó de leer todas las cajas a una búsqueda binaria. Se contrastan 840 distribuciones con la función de referencia. Al pasar por cada posible posición, el máximo fue de 16 lecturas para 10 000 párrafos y de 19 para 100 000. Son mediciones geométricas simuladas, no tiempos de renderizado. La creación inicial del texto aún crece con el tamaño del capítulo. Si cambia a columnas, se debe revisar el supuesto de orden vertical.
- El selector nativo sustituye los puntos de 5 px. La prueba móvil cubre un ancho de 320 px, 160 capítulos, 2 000 párrafos, cambio de capítulo en ambos sentidos, reinicio del avance y solicitudes diferidas. Otra prueba cubre el ajuste de tamaño de letra y el retorno de foco a 390 px.
- El trabajador de servicio conserva las descargas y cachés ajenas. Cuando falla el almacenamiento, entrega la respuesta de red disponible. No almacena la API ni las respuestas parciales. Una descarga nueva sigue necesitando espacio libre.

## Reproducción

Con Node 24 y las dependencias bloqueadas, ejecutar `npm run check`, `npm test`, `npm run build` y `npm run check:bundle`. Para aislar los límites del lector y caché se puede usar `node --import tsx --test tests/reading-performance.test.ts tests/experience-shell.test.ts tests/worker-cache.test.ts`. El flujo de navegador de GitHub ejecuta `node --import tsx scripts/ui-reliability-browser-qa.mjs` con Chromium y datos sintéticos.

La siguiente medición útil es comparar en el mismo teléfono la apertura en frío, el desplazamiento de un capítulo extenso y un segundo acceso con caché. Conviene repetir cada caso con y sin música en la misma red.
