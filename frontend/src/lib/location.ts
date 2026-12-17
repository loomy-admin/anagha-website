export type DetectedAddress = {
  pincode: string;
  addressLine: string;
  street: string;
  locality: string;
  landmark: string;
  city: string;
  state: string;
  display: string;
};

export type GeoPoint = {
  lat: number;
  lng: number;
  accuracy: number;
};

function geoErrorMessage(error: GeolocationPositionError) {
  if (error.code === error.PERMISSION_DENIED) {
    return 'Location permission was denied. Allow location access, or enter the address manually.';
  }
  if (error.code === error.TIMEOUT) {
    return 'Could not get your location in time. Try again, or enter the address manually.';
  }
  return 'Could not read your current location. Enter the address manually.';
}

export function geolocationSupported() {
  return typeof window !== 'undefined' && 'geolocation' in navigator;
}

export function getCurrentLocation(): Promise<GeoPoint> {
  return new Promise((resolve, reject) => {
    if (!geolocationSupported()) {
      reject(new Error('This browser does not support location.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        }),
      (error) => reject(new Error(geoErrorMessage(error))),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  });
}

export function watchLiveLocation(
  onUpdate: (point: GeoPoint) => void,
  onError: (message: string, code: number) => void,
) {
  if (!geolocationSupported()) {
    onError('This browser does not support location.', 0);
    return () => undefined;
  }
  const watchId = navigator.geolocation.watchPosition(
    (position) =>
      onUpdate({
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy,
      }),
    (error) => onError(geoErrorMessage(error), error.code),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 },
  );
  return () => navigator.geolocation.clearWatch(watchId);
}

export async function reverseGeocode(lat: number, lng: number): Promise<DetectedAddress> {
  const url = `/api/site/geocode/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`;
  const res = await fetch(url, { cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not look up this location');
  return body.data as DetectedAddress;
}

export function movedFarEnough(prev: GeoPoint | null, next: GeoPoint, meters = 35) {
  if (!prev) return true;
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(next.lat - prev.lat);
  const dLng = toRad(next.lng - prev.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(prev.lat)) * Math.cos(toRad(next.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) >= meters;
}
