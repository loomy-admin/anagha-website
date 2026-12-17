import { Router } from 'express';

const router = Router();

type DetectedAddress = {
  pincode: string;
  addressLine: string;
  street: string;
  locality: string;
  landmark: string;
  city: string;
  state: string;
  display: string;
};

function asCoord(value: unknown, min: number, max: number) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function text(value: unknown) {
  return String(value || '').trim();
}

function pincodeOf(value: unknown) {
  const digits = text(value).replace(/\D/g, '');
  return digits.length === 6 ? digits : '';
}

function fromNominatim(payload: Record<string, unknown>): DetectedAddress {
  const address = (payload.address && typeof payload.address === 'object' ? payload.address : {}) as Record<
    string,
    unknown
  >;
  const house = text(address.house_number || address.house_name || address.building || address.premises);
  const road = text(address.road || address.pedestrian || address.residential || address.footway || address.path);
  const subArea = text(address.neighbourhood || address.quarter || address.commercial || address.industrial);
  const locality = text(
    address.suburb || address.neighbourhood || address.village || address.hamlet || address.city_district || address.town,
  );
  const city = text(address.city || address.town || address.municipality || address.state_district || address.county);
  const state = text(address.state);
  const pincode = pincodeOf(address.postcode);
  const amenity = text(address.amenity || address.shop || address.office || address.tourism || address.leisure);
  const display = text(payload.display_name);
  const firstDisplayPart = display
    .split(',')
    .map((part) => part.trim())
    .find((part) => part && part !== city && part !== state && part !== pincode) || '';

  const street = road || subArea || locality;
  const addressLine = house || [amenity, road].filter(Boolean).join(', ') || firstDisplayPart || street || locality;
  const resolvedLocality = locality || subArea || city;
  const landmark =
    (amenity && amenity !== road && amenity !== house ? amenity : '') ||
    (subArea && subArea !== street && subArea !== addressLine ? subArea : '');

  return {
    pincode,
    addressLine,
    street,
    locality: resolvedLocality,
    landmark,
    city,
    state,
    display,
  };
}

router.get('/reverse', async (req, res) => {
  const lat = asCoord(req.query.lat, -90, 90);
  const lng = asCoord(req.query.lng, -180, 180);
  if (lat == null || lng == null) {
    res.status(400).json({ error: 'Valid latitude and longitude are required' });
    return;
  }

  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('zoom', '18');

    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AnaghaJewellers/1.0 (https://anaghajewellers.com)',
      },
      signal: AbortSignal.timeout(8000),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      res.status(502).json({ error: 'Could not look up this location' });
      return;
    }
    const detected = fromNominatim(body);
    if (!detected.city && !detected.state && !detected.pincode && !detected.locality) {
      res.status(404).json({ error: 'No address found for this location' });
      return;
    }
    res.json({ data: detected });
  } catch (err) {
    console.error('[geocode]', err);
    res.status(502).json({ error: 'Could not look up this location' });
  }
});

export default router;
