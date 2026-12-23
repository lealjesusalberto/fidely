import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Search, Navigation, Crosshair, MapPin, ZoomIn, ZoomOut } from 'lucide-react';

// Decodificador estándar de Google Plus Codes (Open Location Code)
const OLC_ALPHABET = '23456789CFGHJMPQRVWX';
const OLC_PAIR_RESOLUTIONS = [20.0, 1.0, 0.05, 0.0025, 0.000125];

function decodeFullPlusCode(fullCode) {
  const clean = fullCode.toUpperCase().replace(/\+/g, '').replace(/0/g, '');
  let lat = -90.0;
  let lng = -180.0;
  let latPlace = 400.0;
  let lngPlace = 400.0;

  const pairCount = Math.min(10, Math.floor(clean.length / 2) * 2);
  for (let i = 0; i < pairCount; i += 2) {
    latPlace /= 20.0;
    lngPlace /= 20.0;
    const latDigit = OLC_ALPHABET.indexOf(clean[i]);
    const lngDigit = OLC_ALPHABET.indexOf(clean[i + 1]);
    if (latDigit < 0 || lngDigit < 0) return null;
    lat += latDigit * latPlace;
    lng += lngDigit * lngPlace;
  }

  for (let i = 10; i < clean.length; i++) {
    latPlace /= 5.0;
    lngPlace /= 4.0;
    const digit = OLC_ALPHABET.indexOf(clean[i]);
    if (digit < 0) return null;
    const row = Math.floor(digit / 4);
    const col = digit % 4;
    lat += row * latPlace;
    lng += col * lngPlace;
  }

  return {
    lat: parseFloat((lat + latPlace / 2.0).toFixed(6)),
    lng: parseFloat((lng + lngPlace / 2.0).toFixed(6))
  };
}

function encodePrefixPairs(lat, lng, prefixLen) {
  let adjLat = Math.min(90, Math.max(-90, lat)) + 90.0;
  let adjLng = ((lng + 180.0) % 360.0 + 360.0) % 360.0;
  let code = '';
  let latRes = 400.0;
  let lngRes = 400.0;
  for (let i = 0; i < prefixLen / 2; i++) {
    latRes /= 20.0;
    lngRes /= 20.0;
    const latDigit = Math.min(19, Math.floor(adjLat / latRes));
    const lngDigit = Math.min(19, Math.floor(adjLng / lngRes));
    adjLat -= latDigit * latRes;
    adjLng -= lngDigit * lngRes;
    code += OLC_ALPHABET[latDigit] + OLC_ALPHABET[lngDigit];
  }
  return code;
}

function recoverAndDecodePlusCode(shortOrFullCode, refLat, refLng) {
  const upper = shortOrFullCode.toUpperCase().trim();
  const plusIdx = upper.indexOf('+');
  if (plusIdx < 0) return null;

  if (plusIdx >= 8) {
    return decodeFullPlusCode(upper);
  }

  const paddingLen = 8 - plusIdx;
  const resolution = OLC_PAIR_RESOLUTIONS[Math.floor(paddingLen / 2) - 1] || 1.0;
  const prefix = encodePrefixPairs(refLat, refLng, paddingLen);
  const fullCode = prefix + upper;
  const decoded = decodeFullPlusCode(fullCode);
  if (!decoded) return null;

  let lat = decoded.lat;
  let lng = decoded.lng;
  const halfRes = resolution / 2.0;
  if (refLat + halfRes < lat && lat - resolution >= -90) lat -= resolution;
  else if (refLat - halfRes > lat && lat + resolution <= 90) lat += resolution;

  if (refLng + halfRes < lng) lng -= resolution;
  else if (refLng - halfRes > lng) lng += resolution;

  return {
    lat: parseFloat(lat.toFixed(6)),
    lng: parseFloat(lng.toFixed(6))
  };
}

// Custom Pin Icon using HTML/SVG to avoid broken image assets
const createStorePinIcon = () => {
  return L.divIcon({
    className: 'custom-store-marker',
    html: `
      <div style="
        position: relative;
        width: 38px;
        height: 38px;
        display: flex;
        align-items: center;
        justify-content: center;
      ">
        <div style="
          width: 34px;
          height: 34px;
          background: #9C382A;
          border: 2.5px solid #FFFFFF;
          border-radius: 50% 50% 50% 0;
          transform: rotate(-45deg);
          box-shadow: 0 4px 14px rgba(156, 56, 42, 0.45);
          display: flex;
          align-items: center;
          justify-content: center;
        ">
          <span style="transform: rotate(45deg); font-size: 15px; line-height: 1;">🏪</span>
        </div>
      </div>
    `,
    iconSize: [38, 38],
    iconAnchor: [19, 36],
    popupAnchor: [0, -36]
  });
};

export default function StoreMapPicker({
  latitude,
  longitude,
  radius = 500,
  onChangeLocation,
  storeName = 'Tu Comercio'
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markerRef = useRef(null);
  const circleRef = useRef(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchError, setSearchError] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isLocating, setIsLocating] = useState(false);

  // Coordenadas por defecto (Caracas como centro neutro si no hay coordenadas)
  const parsedLat = parseFloat(latitude);
  const parsedLng = parseFloat(longitude);
  const hasValidCoords = !isNaN(parsedLat) && !isNaN(parsedLng) && parsedLat !== 0 && parsedLng !== 0;

  const defaultCenter = hasValidCoords ? [parsedLat, parsedLng] : [10.4806, -66.9036];
  const defaultZoom = hasValidCoords ? 16 : 13;

  // Inicializar mapa de Leaflet
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: defaultCenter,
      zoom: defaultZoom,
      zoomControl: false
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap'
    }).addTo(map);

    // Controles de zoom abajo a la derecha
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const pinIcon = createStorePinIcon();

    // Crear marcador si hay coordenadas o en centro por defecto
    const initialPos = defaultCenter;
    const marker = L.marker(initialPos, {
      icon: pinIcon,
      draggable: true
    }).addTo(map);

    marker.bindPopup(`<strong>${storeName}</strong><br/><span style="font-size:11px;color:#666;">Arrastra el pin o toca el mapa para fijar tu ubicación</span>`);

    // Radio de geocerca alrededor del local
    const circle = L.circle(initialPos, {
      radius: Number(radius) || 500,
      color: '#9C382A',
      fillColor: '#9C382A',
      fillOpacity: 0.12,
      weight: 1.5,
      dashArray: '4, 6'
    }).addTo(map);

    // Evento al arrastrar el marcador
    marker.on('dragend', (e) => {
      const pos = e.target.getLatLng();
      const lat = parseFloat(pos.lat.toFixed(6));
      const lng = parseFloat(pos.lng.toFixed(6));
      circle.setLatLng([lat, lng]);
      if (onChangeLocation) {
        onChangeLocation({ lat, lng });
      }
    });

    // Evento al hacer clic en cualquier punto del mapa
    map.on('click', (e) => {
      const lat = parseFloat(e.latlng.lat.toFixed(6));
      const lng = parseFloat(e.latlng.lng.toFixed(6));
      marker.setLatLng([lat, lng]);
      circle.setLatLng([lat, lng]);
      if (onChangeLocation) {
        onChangeLocation({ lat, lng });
      }
    });

    mapInstanceRef.current = map;
    markerRef.current = marker;
    circleRef.current = circle;

    // Forzar redibujado correcto tras render inicial
    setTimeout(() => {
      map.invalidateSize();
    }, 200);

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
  }, []);

  // Actualizar posición del marcador cuando cambian las coordenadas externas
  useEffect(() => {
    if (!mapInstanceRef.current || !markerRef.current || !circleRef.current) return;
    if (hasValidCoords) {
      const newPos = [parsedLat, parsedLng];
      markerRef.current.setLatLng(newPos);
      circleRef.current.setLatLng(newPos);
      mapInstanceRef.current.panTo(newPos);
    }
  }, [latitude, longitude]);

  // Actualizar radio de la geocerca
  useEffect(() => {
    if (!circleRef.current) return;
    circleRef.current.setRadius(Number(radius) || 500);
  }, [radius]);

  const applyMapPoint = (latNum, lngNum, zoomLevel = 16) => {
    const lat = parseFloat(parseFloat(latNum).toFixed(6));
    const lng = parseFloat(parseFloat(lngNum).toFixed(6));
    if (isNaN(lat) || isNaN(lng)) return;

    if (mapInstanceRef.current && markerRef.current && circleRef.current) {
      mapInstanceRef.current.setView([lat, lng], zoomLevel);
      markerRef.current.setLatLng([lat, lng]);
      circleRef.current.setLatLng([lat, lng]);
    }
    if (onChangeLocation) {
      onChangeLocation({ lat, lng });
    }
  };

  const queryGeocodeProviders = async (queryText, centerLat, centerLng) => {
    const results = [];

    // 1. Photon (OSM CORS-friendly, sesgado hacia el centro actual del mapa)
    try {
      const bias = (!isNaN(centerLat) && !isNaN(centerLng)) ? `&lat=${centerLat}&lon=${centerLng}` : '';
      const photonRes = await fetch(
        `https://photon.komoot.io/api/?q=${encodeURIComponent(queryText)}&limit=5${bias}`
      );
      if (photonRes.ok) {
        const photonData = await photonRes.json();
        if (Array.isArray(photonData?.features)) {
          photonData.features.forEach((f, idx) => {
            const coords = f.geometry?.coordinates;
            if (Array.isArray(coords) && coords.length >= 2) {
              const p = f.properties || {};
              const labelParts = [p.name, p.street, p.city || p.town || p.village, p.state, p.country].filter(Boolean);
              results.push({
                id: `ph-${idx}-${coords[1]}-${coords[0]}`,
                label: labelParts.join(', ') || queryText,
                lat: parseFloat(coords[1]),
                lng: parseFloat(coords[0])
              });
            }
          });
        }
      }
    } catch (photonErr) {
      console.warn('Photon geocoding fallback:', photonErr);
    }

    if (results.length > 0) return results;

    // 2. Respaldo Nominatim
    try {
      const nomRes = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&accept-language=es&q=${encodeURIComponent(queryText)}&limit=5`,
        { headers: { 'Accept': 'application/json' } }
      );
      if (nomRes.ok) {
        const nomData = await nomRes.json();
        if (Array.isArray(nomData)) {
          nomData.forEach((item, idx) => {
            const lat = parseFloat(item.lat);
            const lng = parseFloat(item.lon);
            if (!isNaN(lat) && !isNaN(lng)) {
              results.push({
                id: `nom-${idx}-${lat}-${lng}`,
                label: item.display_name || queryText,
                lat,
                lng
              });
            }
          });
        }
      }
    } catch (nomErr) {
      console.warn('Nominatim geocoding fallback:', nomErr);
    }

    return results;
  };

  // Parsear coordenadas en formato decimal ("10.4806, -66.9036") o DMS ("10°19'14.7\"N 65°58'44.6\"W")
  const parseCoordinatesInput = (input) => {
    if (!input) return null;
    const trimmed = input.trim();

    // 0. Coordenadas dentro de URL o formato @lat,lng (ej. Google Maps)
    const atMatch = trimmed.match(/@(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
    if (atMatch) {
      const lat = parseFloat(atMatch[1]);
      const lng = parseFloat(atMatch[2]);
      if (!isNaN(lat) && !isNaN(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }

    // 1. Formato decimal (ej. "10.4806, -66.9036" o "10.4806 -66.9036")
    const decMatch = trimmed.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (decMatch) {
      const lat = parseFloat(decMatch[1]);
      const lng = parseFloat(decMatch[2]);
      if (!isNaN(lat) && !isNaN(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }

    // 2. Formato DMS (ej. 10°19'14.7"N 65°58'44.6"W o 10° 19' 14.7" N, 65° 58' 44.6" O)
    const dmsRegex = /(\d+(?:\.\d+)?)\s*[°º]\s*(\d+(?:\.\d+)?)?\s*['′]?\s*(\d+(?:\.\d+)?)?\s*(?:["″]|'')?\s*([NSEWO])/gi;
    const matches = [...trimmed.matchAll(dmsRegex)];
    if (matches.length >= 2) {
      const toDecimal = (m) => {
        const deg = parseFloat(m[1] || '0');
        const min = parseFloat(m[2] || '0');
        const sec = parseFloat(m[3] || '0');
        const dir = (m[4] || '').toUpperCase();
        let val = deg + (min / 60) + (sec / 3600);
        if (dir === 'S' || dir === 'W' || dir === 'O') val = -val;
        return { val, dir };
      };

      const first = toDecimal(matches[0]);
      const second = toDecimal(matches[1]);
      let lat = first.val;
      let lng = second.val;

      // Por si el usuario pegó longitud primero y latitud después
      if ((first.dir === 'E' || first.dir === 'W' || first.dir === 'O') && (second.dir === 'N' || second.dir === 'S')) {
        lat = second.val;
        lng = first.val;
      }

      if (!isNaN(lat) && !isNaN(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }

    return null;
  };

  // Búsqueda de dirección con Photon + Nominatim y soporte de intersecciones / coordenadas
  const handleSearchLocation = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (e && e.stopPropagation) e.stopPropagation();
    const q = searchQuery.trim();
    if (!q) return;

    setIsSearching(true);
    setSearchError('');
    setSearchResults([]);

    try {
      // Si el usuario pegó coordenadas directas (decimales o DMS como 10°19'14.7"N 65°58'44.6"W)
      const parsedCoords = parseCoordinatesInput(q);
      if (parsedCoords) {
        applyMapPoint(parsedCoords.lat, parsedCoords.lng, 17);
        setIsSearching(false);
        return;
      }

      const mapCenter = mapInstanceRef.current?.getCenter?.();
      const cLat = mapCenter ? mapCenter.lat : defaultCenter[0];
      const cLng = mapCenter ? mapCenter.lng : defaultCenter[1];

      // Soporte nativo para Google Plus Codes (ej. "HRHC+F72, Mérida 5101, Mérida" o "76HWHRHC+F72")
      const plusMatch = q.match(/\b([23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,3})\b/i);
      if (plusMatch) {
        const plusCode = plusMatch[1].toUpperCase();
        const plusIdx = plusCode.indexOf('+');
        let refLat = cLat;
        let refLng = cLng;

        if (plusIdx < 8) {
          const localityRaw = q.replace(plusMatch[0], '').replace(/^[\s,]+|[\s,]+$/g, '');
          const localityClean = localityRaw.replace(/\b\d{4,5}\b/g, '').replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');
          const localityQueries = [localityClean, localityRaw].filter(Boolean);
          for (const locQ of localityQueries) {
            const locResults = await queryGeocodeProviders(locQ, cLat, cLng);
            if (locResults.length > 0) {
              refLat = locResults[0].lat;
              refLng = locResults[0].lng;
              break;
            }
          }
        }

        const plusCoords = recoverAndDecodePlusCode(plusCode, refLat, refLng);
        if (plusCoords) {
          applyMapPoint(plusCoords.lat, plusCoords.lng, 17);
          setSearchResults([{
            id: `plus-${plusCode}`,
            label: `${plusCode} (${plusCoords.lat}, ${plusCoords.lng})`,
            lat: plusCoords.lat,
            lng: plusCoords.lng
          }]);
          setIsSearching(false);
          return;
        }
      }

      let results = await queryGeocodeProviders(q, cLat, cLng);

      // Si es una intersección (ej. "Calle X con Calle Y") y no hubo resultado exacto, intentar con cada calle por separado
      if (results.length === 0 && /\b(con|y|entre|esquina|esq\.?)\b/i.test(q)) {
        const parts = q.split(/\b(?:con|y|entre|esquina|esq\.?)\b/i).map(s => s.trim()).filter(s => s.length >= 3);
        for (const part of parts) {
          results = await queryGeocodeProviders(part, cLat, cLng);
          if (results.length > 0) break;
        }
      }

      if (results.length > 0) {
        applyMapPoint(results[0].lat, results[0].lng, 16);
        setSearchResults(results);
      } else {
        setSearchError('No se encontró esa dirección. Prueba agregando la ciudad (ej. "Calle Colón, Caracas" o "Plaza Altamira").');
      }
    } catch (err) {
      console.warn('Error buscando ubicación en mapa:', err);
      setSearchError('No se pudo conectar con el servicio de búsqueda de direcciones. Puedes mover el pin rojo manualmente.');
    } finally {
      setIsSearching(false);
    }
  };

  // Geolocalización del navegador
  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      alert('Tu navegador no soporta geolocalización.');
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false);
        const lat = parseFloat(pos.coords.latitude.toFixed(6));
        const lng = parseFloat(pos.coords.longitude.toFixed(6));

        if (mapInstanceRef.current && markerRef.current && circleRef.current) {
          mapInstanceRef.current.setView([lat, lng], 17);
          markerRef.current.setLatLng([lat, lng]);
          circleRef.current.setLatLng([lat, lng]);
        }

        if (onChangeLocation) {
          onChangeLocation({ lat, lng });
        }
      },
      (err) => {
        setIsLocating(false);
        console.warn('Geolocation error:', err);
        alert('No se pudo obtener la ubicación automáticamente desde tu navegador. Puedes mover el pin rojo directamente en el mapa.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  return (
    <div style={{
      background: '#FFFFFF',
      border: '1.5px solid #EEDCD5',
      borderRadius: '16px',
      overflow: 'hidden',
      marginBottom: '14px',
      boxShadow: '0 2px 10px rgba(0,0,0,0.04)'
    }}>
      {/* Barra superior de herramientas del mapa */}
      <div style={{
        padding: '10px 12px',
        background: '#FAF8F5',
        borderBottom: '1px solid #EEDCD5',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '8px'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <MapPin size={15} color="var(--c-primary)" />
          <span style={{ fontSize: '0.78rem', fontWeight: 800, color: 'var(--text-main)' }}>
            Fijar Ubicación en el Mapa
          </span>
          <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
            (Haz clic o arrastra el pin)
          </span>
        </div>

        {/* Botón GPS */}
        <button
          type="button"
          onClick={handleLocateMe}
          disabled={isLocating}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            background: 'var(--c-primary)',
            color: '#FFFFFF',
            border: 'none',
            padding: '5px 10px',
            borderRadius: '8px',
            fontSize: '0.72rem',
            fontWeight: 700,
            cursor: isLocating ? 'wait' : 'pointer'
          }}
          title="Centrar en mi posición actual"
        >
          <Navigation size={12} />
          <span>{isLocating ? 'Localizando...' : 'Mi Ubicación GPS'}</span>
        </button>
      </div>

      {/* Buscador de dirección en el mapa (sin <form> anidado para no chocar con el form del modal) */}
      <div style={{ display: 'flex', flexDirection: 'column', background: '#FFFFFF', borderBottom: '1px solid #F3EDE6' }}>
        <div style={{ display: 'flex', padding: '8px 10px', gap: '6px' }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }} />
            <input
              type="text"
              placeholder="Buscar dirección, ciudad o coordenadas (ej. 10°19'14.7&quot;N 65°58'44.6&quot;W)..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (searchError) setSearchError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleSearchLocation(e);
                }
              }}
              style={{
                width: '100%',
                padding: '6px 10px 6px 30px',
                borderRadius: '8px',
                border: '1px solid #EEDCD5',
                fontSize: '0.75rem',
                background: '#FAF8F5',
                boxSizing: 'border-box'
              }}
            />
          </div>
          <button
            type="button"
            onClick={handleSearchLocation}
            disabled={isSearching}
            className="btn btn-secondary"
            style={{ padding: '6px 12px', fontSize: '0.74rem', fontWeight: 700, cursor: isSearching ? 'wait' : 'pointer' }}
          >
            {isSearching ? 'Buscando...' : 'Buscar'}
          </button>
        </div>

        {searchError && (
          <div style={{ padding: '0 12px 8px', fontSize: '0.72rem', color: '#B91C1C', fontWeight: 600 }}>
            {searchError}
          </div>
        )}

        {searchResults.length > 1 && (
          <div style={{ padding: '0 10px 8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748B', paddingLeft: '2px' }}>
              Resultados encontrados (haz clic para centrar):
            </div>
            {searchResults.map((resItem) => (
              <button
                key={resItem.id}
                type="button"
                onClick={() => {
                  applyMapPoint(resItem.lat, resItem.lng, 16);
                  setSearchResults([]);
                }}
                style={{
                  textAlign: 'left',
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: '1px solid #EEDCD5',
                  background: '#FAF8F5',
                  fontSize: '0.73rem',
                  color: '#1E293B',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <MapPin size={12} color="var(--c-primary)" style={{ flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{resItem.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Contenedor del Mapa */}
      <div
        ref={mapContainerRef}
        style={{
          width: '100%',
          height: '280px',
          background: '#E5E7EB',
          position: 'relative',
          cursor: 'crosshair',
          zIndex: 1
        }}
      />

      {/* Footer del mapa con coordenadas actuales */}
      <div style={{
        padding: '8px 12px',
        background: '#FAF8F5',
        borderTop: '1px solid #EEDCD5',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontSize: '0.72rem',
        color: 'var(--text-muted)',
        flexWrap: 'wrap',
        gap: '6px'
      }}>
        <div>
          {hasValidCoords ? (
            <span>
              📍 <strong>{parsedLat.toFixed(6)}, {parsedLng.toFixed(6)}</strong> • Radio: <strong>{radius}m</strong>
            </span>
          ) : (
            <span style={{ color: '#D97706' }}>
              ⚠️ Toca cualquier punto del mapa para fijar tu local.
            </span>
          )}
        </div>
        <div style={{ fontSize: '0.68rem', color: '#166534', fontWeight: 700 }}>
          {hasValidCoords && '✓ Coordenadas sincronizadas con la geocerca'}
        </div>
      </div>
    </div>
  );
}

