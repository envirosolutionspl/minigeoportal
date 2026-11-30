/**
 * Parcel report of geoportal.gov.pl: land register data, plans, terrain and more, with a PDF
 * export. For the parcel at a point it takes PL-1992 X (northing) and Y (easting); for a known
 * parcel its full id, which a point near a boundary could miss.
 */
export function parcelReportUrl(at: [number, number] | string): string {
  const params = new URLSearchParams(typeof at === 'string' ? { parcelId: at } : { x: at[1].toFixed(2), y: at[0].toFixed(2) });
  return `https://mapy.geoportal.gov.pl/imap/parcelInfo/index3_a.html?${params}`;
}
