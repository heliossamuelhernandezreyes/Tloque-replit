# Mecenazgo, Tinta y licencia comercial

La versión `2026-12-30.2` define los precios de prueba. El reparto del apoyo depende del medio de pago. La regalía comercial por ejemplar es fija con tarjeta o Tinta nueva. Antes de cobrar se requiere revisión comercial y aceptación del titular para cada edición. Los comprobantes anteriores conservan sus términos.

## Prestaciones

La lectura pública es gratuita. El mecenazgo concede una edición digital permanente dentro de la app, descarga autorizada y tres folios para tres ejemplares físicos totales. Cada ejemplar puede conservarse o regalarse gratuitamente a compañeros solo con la nueva autorización expresa `personalGifts`. No se entrega al destinatario un nuevo archivo ni un canje digital. Los folios no se reponen por regalar. El mecenazgo actual se concede una vez por lector y obra; no es una suscripción mensual ni un ingreso recurrente garantizado.

La licencia comercial se adquiere de manera independiente. Cada compra autoriza fabricar **un ejemplar físico nuevo** y realizar su primera distribución comercial de esa edición, en México. El ejemplar lleva folio, QR y clave de canje. Reintentar la misma compra o preparar de nuevo el archivo conserva el folio y la clave. Cada ejemplar adicional requiere otra licencia. Un PDF descargado puede copiarse fuera de Tloque. El registro controla los folios y los canjes. La primera cuenta legítima conserva su único canje digital; vender, regalar o devolver el libro físico no lo reinicia. La reventa del mismo soporte es distinta de una nueva reproducción. El vendedor debe declarar el estado del canje y entregar una clave sin usar cuando así lo ofrezca. No se ceden derechos de autor, exclusividad, obras futuras ni entrenamiento de IA.

Las nuevas recompensas de mecenazgo con Tinta incluyen las tarjetas que el autor haya configurado como recompensas y autorizado para esa obra, sin inventar una cantidad fija. El nuevo pago directo no incluye esa recompensa; no se retiran tarjetas ni derechos históricos. Una tarjeta ya adquirida se conserva con las protecciones existentes.

## Moneda, precios y regalías

Los precios se expresan en MXN. La referencia de US$1 que aparece junto a las ofertas de $20 es orientativa. La solicitud de cobro usa MXN y el medio de pago puede convertir la moneda. Las recargas nuevas entregan 10 Tintas por peso. Papel mantiene su circuito separado para IA y voz.

| Modalidad | Tintas | Precio directo | Autor con Tinta nueva | Autor con tarjeta | Tloque antes de costos, Tinta / tarjeta |
|---|---:|---:|---:|---:|---:|
| Apoyo a libro o saga | 200 | $20 | $18 (90%) | $10 (50%) | $2 / $10 |
| Apoyo a cuento | 100 | $10 | $5 (50%) | $3 (30%) | $5 / $7 |
| Licencia comercial de cualquier categoría | 200 | $20 | $18 fijos | $18 fijos | $2 / $2 |

Estos son los valores predeterminados. Revisar `PATRONAGE_BOOK_MXN_CENTS`, `PATRONAGE_STORY_MXN_CENTS` y `COMMERCIAL_LICENSE_MXN_CENTS` antes de desplegar. Los mínimos respectivos son 2000, 1000 y 2000 centavos. El máximo es 1000000 centavos. Un valor inválido bloquea la operación. Un cambio de precio directo requiere actualizar la autorización. La regalía comercial se mantiene en 1800 centavos con fondos nuevos.

| Paquete | Tintas | Precio | Ejemplo de uso |
|---|---:|---:|---|
| Entrada | 200 | $20 | Un libro, dos cuentos o una licencia comercial |
| Gota | 300 | $30 | Un libro y un cuento |
| Tintero | 400 | $40 | Dos libros |
| Biblioteca | 1,000 | $100 | Cinco libros |
| Archivo | 2,000 | $200 | Diez libros |

Los paquetes contienen créditos pagados. El modo de prueba gratuito exige una configuración explícita de desarrollo y se deshabilita en producción.

## Efectivo y margen

Los siguientes ejemplos suponen que el lector gasta toda su recarga en obras distintas. Se aplica la [tarifa estándar de Stripe México para tarjetas nacionales](https://stripe.com/mx/pricing), consultada el 30 de diciembre de 2026, de 3.6% más $3 por transacción. Los cálculos excluyen IVA, Connect, liquidaciones, impuestos, incidencias y operación. Verificar las condiciones reales antes de habilitar el cobro.

| Un cobro en MXN | Ingreso | Titulares | Comisión ilustrativa | Saldo de Tloque antes de otros costos |
|---|---:|---:|---:|---:|
| Un libro directo | $20 | $10 | $3.72 | $6.28 |
| Un cuento directo | $10 | $3 | $3.36 | $3.64 |
| Una licencia directa | $20 | $18 | $3.72 | −$1.72 |
| Entrada gastada en un libro o licencia | $20 | $18 | $3.72 | −$1.72 |
| Entrada gastada en dos cuentos | $20 | $10 | $3.72 | $6.28 |
| Tintero gastado en dos libros | $40 | $36 | $4.44 | −$0.44 |
| Biblioteca gastada en cinco libros | $100 | $90 | $6.60 | $3.40 |
| Archivo gastado en diez libros | $200 | $180 | $10.20 | $9.80 |

El cargo fijo se paga una vez por recarga. El saldo aún disponible en el monedero sigue pendiente de consumo. Los costos del procesador corresponden a Tloque y pueden superar su participación. Los cálculos excluyen el precio de venta del ejemplar físico y los gastos del impresor.

Los créditos pagados se consumen con su respaldo proporcional. Si una recarga anterior de 200 Tintas costó $30, un apoyo de 200 Tintas consume ese respaldo y mantiene su precio nominal de $20. La orden guarda el respaldo para la conciliación, el comprobante conserva la base editorial y el cargo adicional a tarjeta es cero. El último gasto agota los centavos restantes.

## Compatibilidad y trazabilidad

La unidad interna histórica permanece sin cambios. La interfaz muestra veinte Tintas por unidad interna: los antiguos 10 equivalen a 200 visibles. No se reescriben ledger, saldo, compras, respaldo ni recibos. Las APIs mantienen unidades internas e informan `tintaDisplayScale: 20`; los nuevos comprobantes económicos incluyen `displayScale: 20`. Los recibos históricos se muestran con su propia escala original, no multiplicando retroactivamente su texto.

`wallet_orders.funding_policy = paid-proportional-v2` identifica recargas nuevas pagadas. Sus créditos y sus ajustes registran el desglose exacto `funding` en `wallet_ledger`. Los movimientos históricos sin desglose pertenecen al fondo histórico. Se gasta primero Tinta nueva pagada; después Tinta histórica. El fondo histórico mantiene efectivo primero a $2 por unidad interna, sin tomar respaldo de recargas nuevas. Un bono histórico sin respaldo puede seguir entregando el beneficio autorizado, pero no genera regalía liquidable: se informa expresamente en la cotización. Esto no crea bonos nuevos. Un saldo nuevo insuficientemente respaldado requiere conciliación antes de prometer su regalía.

Un gasto mixto conserva sus dos fuentes. En una licencia comercial nueva, la fracción de unidades pagadas nuevas recibe su proporción de los $18 fijos; la fracción histórica conserva el 75% del efectivo histórico realmente atribuido, incluido cero sin respaldo. El desglose informa el resultado exacto antes de aceptar. Un reembolso restaura exactamente unidades y efectivo de cada fuente, con una sola referencia idempotente. Un contracargo de recarga se carga al fondo de esa recarga, mantiene las retenciones y no fabrica efectivo. La nueva columna cumple una restricción de conservación de cantidades y centavos. La migración no reclasifica automáticamente datos históricos.

Los nuevos acuerdos y cotizaciones incluyen versión, edición, aceptación del titular, precio, base, fuentes, centavos de autor/Tloque y plazos. Una nueva autorización sobre el mismo manuscrito crea otro registro inmutable de edición/licencia; no modifica el anterior. Los pagos pendientes históricos continúan usando su acuerdo y cálculo originales. Reintentar conserva la misma operación y la misma petición al procesador.

## Revisión legal y operación física en México

La autorización de reproducción y primera distribución debe constar por escrito con remuneración pactada y alcance específico. Los tres regalos no se justifican como una excepción general de copia privada: se obtienen de la autorización expresa del titular. Antes de vender la edición deben documentarse las facultades sobre todos sus recursos, papel real de editor, impresor, formato/tirada, datos editoriales y de impresión, ISBN cuando proceda, precio público/registro/excepciones aplicables y depósito legal. El contrato y los controles internos no sustituyen esas actuaciones.

La app no es todavía un mercado que cobre y envíe el libro físico. El fabricante/vendedor asume ese cumplimiento operativo y sus costos; el expediente de revisión debe determinar las obligaciones que correspondan realmente a Tloque como operador/editor. No basta con atribuirle un nombre distinto para evitar obligaciones. Los impuestos, facturación y retenciones que resulten exigibles deben resolverse antes de habilitar cobros; no se presume exención por llamar a la operación mecenazgo.

Fuentes primarias consultadas el 3 de noviembre de 2026:

- [LFDA, texto vigente con reforma de 14/05/2026](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFDA.pdf): arts. 27–31, 42, 47, 53–54 y 148.
- [Ley de Fomento para la Lectura y el Libro](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFLL.pdf): arts. 22–26, precio público y excepciones.
- [Ley Federal de Protección al Consumidor](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPC.pdf): información, precio total y contratación a distancia.
- [Ley General de Bibliotecas](https://www.diputados.gob.mx/LeyesBiblio/pdf/LGB.pdf): depósito legal, arts. 33–39.
- [Stripe Connect](https://stripe.com/mx/connect/pricing). Revisar los costos del servicio contratado antes de operar.
