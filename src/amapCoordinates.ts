const PI = Math.PI;
const AXIS = 6_378_245;
const ECCENTRICITY = 0.006693421622965943;

function outsideChina(longitude: number, latitude: number): boolean {
  return longitude < 72.004 || longitude > 137.8347 || latitude < 0.8293 || latitude > 55.8271;
}

function transformLatitude(longitude: number, latitude: number): number {
  let value = -100 + 2 * longitude + 3 * latitude + 0.2 * latitude * latitude
    + 0.1 * longitude * latitude + 0.2 * Math.sqrt(Math.abs(longitude));
  value += (20 * Math.sin(6 * longitude * PI) + 20 * Math.sin(2 * longitude * PI)) * 2 / 3;
  value += (20 * Math.sin(latitude * PI) + 40 * Math.sin(latitude / 3 * PI)) * 2 / 3;
  value += (160 * Math.sin(latitude / 12 * PI) + 320 * Math.sin(latitude * PI / 30)) * 2 / 3;
  return value;
}

function transformLongitude(longitude: number, latitude: number): number {
  let value = 300 + longitude + 2 * latitude + 0.1 * longitude * longitude
    + 0.1 * longitude * latitude + 0.1 * Math.sqrt(Math.abs(longitude));
  value += (20 * Math.sin(6 * longitude * PI) + 20 * Math.sin(2 * longitude * PI)) * 2 / 3;
  value += (20 * Math.sin(longitude * PI) + 40 * Math.sin(longitude / 3 * PI)) * 2 / 3;
  value += (150 * Math.sin(longitude / 12 * PI) + 300 * Math.sin(longitude / 30 * PI)) * 2 / 3;
  return value;
}

export function wgs84ToGcj02(longitude: number, latitude: number) {
  if (outsideChina(longitude, latitude)) return { longitude, latitude };
  let latitudeDelta = transformLatitude(longitude - 105, latitude - 35);
  let longitudeDelta = transformLongitude(longitude - 105, latitude - 35);
  const latitudeRadians = latitude / 180 * PI;
  const magic = Math.sin(latitudeRadians);
  const magicSquared = 1 - ECCENTRICITY * magic * magic;
  const rootMagic = Math.sqrt(magicSquared);
  latitudeDelta = latitudeDelta * 180 / ((AXIS * (1 - ECCENTRICITY)) / (magicSquared * rootMagic) * PI);
  longitudeDelta = longitudeDelta * 180 / (AXIS / rootMagic * Math.cos(latitudeRadians) * PI);
  return { longitude: longitude + longitudeDelta, latitude: latitude + latitudeDelta };
}

export function gcj02ToWgs84(longitude: number, latitude: number) {
  if (outsideChina(longitude, latitude)) return { longitude, latitude };
  let guess = { longitude, latitude };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const converted = wgs84ToGcj02(guess.longitude, guess.latitude);
    const longitudeError = longitude - converted.longitude;
    const latitudeError = latitude - converted.latitude;
    guess = { longitude: guess.longitude + longitudeError, latitude: guess.latitude + latitudeError };
    if (Math.abs(longitudeError) < 1e-8 && Math.abs(latitudeError) < 1e-8) break;
  }
  return guess;
}
