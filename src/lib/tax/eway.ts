/** Days an e-way bill is valid. The km per day come from settings (200, or 20 for over-dimensional cargo). */
export function ewayValidityDays(distanceKm: number, kmPerDay: number): number {
  if (!Number.isInteger(distanceKm) || distanceKm < 1 || !Number.isInteger(kmPerDay) || kmPerDay < 1) throw new Error("Distance must be a whole number of km");
  return Math.ceil(distanceKm / kmPerDay);
}
