import React, { useEffect, useRef } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
} from '@vis.gl/react-google-maps';
import { MapPin } from 'lucide-react';
import type { Coordinates } from '../types';
import { formatCoordinates, formatDistance } from '../utils/geofence';

export interface MapEventPin {
  id: string;
  label: string;
  lat: number;
  lng: number;
  inside: boolean;
  subtitle?: string;
}

interface GeofenceCircleProps {
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  isInside: boolean;
}

const GeofenceCircleOverlay: React.FC<GeofenceCircleProps> = ({
  centerLat,
  centerLng,
  radiusMeters,
  isInside,
}) => {
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Circle) return;

    if (!circleRef.current) {
      circleRef.current = new google.maps.Circle({
        map,
        center: { lat: centerLat, lng: centerLng },
        radius: radiusMeters,
        strokeColor: isInside ? '#059669' : '#DC2626',
        strokeOpacity: 0.9,
        strokeWeight: 2,
        fillColor: isInside ? '#10B981' : '#EF4444',
        fillOpacity: 0.16,
        clickable: false,
      });
    } else {
      circleRef.current.setCenter({ lat: centerLat, lng: centerLng });
      circleRef.current.setRadius(radiusMeters);
      circleRef.current.setOptions({
        strokeColor: isInside ? '#059669' : '#DC2626',
        fillColor: isInside ? '#10B981' : '#EF4444',
      });
    }

    return () => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
    };
  }, [map, centerLat, centerLng, radiusMeters, isInside]);

  return null;
};

interface MapCameraSyncProps {
  centerLat: number;
  centerLng: number;
  zoom: number;
}

const MapCameraSync: React.FC<MapCameraSyncProps> = ({ centerLat, centerLng, zoom }) => {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    map.panTo({ lat: centerLat, lng: centerLng });
    map.setZoom(zoom);
  }, [map, centerLat, centerLng, zoom]);
  return null;
};

interface GeofenceMapProps {
  shopCoords: Coordinates;
  shopName: string;
  radiusMeters: number;
  userCoords?: Coordinates | null;
  isUserInside?: boolean;
  eventPins?: MapEventPin[];
  editableShopCenter?: boolean;
  onSelectShopCenter?: (coords: Coordinates) => void;
  heightClass?: string;
}

const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

export const GeofenceMapProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  if (!MAPS_API_KEY) {
    return <>{children}</>;
  }
  return (
    <APIProvider apiKey={MAPS_API_KEY} language="en" region="US">
      {children}
    </APIProvider>
  );
};

export const GeofenceMap: React.FC<GeofenceMapProps> = ({
  shopCoords,
  shopName,
  radiusMeters,
  userCoords,
  isUserInside = true,
  eventPins = [],
  editableShopCenter = false,
  onSelectShopCenter,
  heightClass = 'h-64',
}) => {
  const computedZoom = radiusMeters <= 120 ? 17 : radiusMeters <= 350 ? 16 : radiusMeters <= 800 ? 15 : 14;

  if (!MAPS_API_KEY) {
    return (
      <div
        className={`${heightClass} w-full rounded-xl border border-slate-200 bg-slate-100 flex flex-col items-center justify-center p-5 text-center`}
      >
        <div className="w-10 h-10 rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-600 mb-2">
          <MapPin className="w-5 h-5" />
        </div>
        <p className="text-sm font-semibold text-slate-900">{shopName} Geofence</p>
        <p className="mt-1 text-xs font-mono-tabular text-slate-600">
          Center: {formatCoordinates(shopCoords.lat, shopCoords.lng)} · Radius {formatDistance(radiusMeters)}
        </p>
        {userCoords && (
          <p className="mt-1 text-xs font-mono-tabular text-slate-500">
            Device GPS: {formatCoordinates(userCoords.lat, userCoords.lng)}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={`${heightClass} w-full rounded-xl overflow-hidden border border-slate-200 relative bg-slate-100`}>
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={{ lat: shopCoords.lat, lng: shopCoords.lng }}
        defaultZoom={computedZoom}
        gestureHandling="greedy"
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '100%' }}
        onClick={(ev) => {
          if (!editableShopCenter || !onSelectShopCenter || !ev.detail?.latLng) return;
          onSelectShopCenter({
            lat: Math.round(ev.detail.latLng.lat * 1_000_000) / 1_000_000,
            lng: Math.round(ev.detail.latLng.lng * 1_000_000) / 1_000_000,
          });
        }}
      >
        <MapCameraSync centerLat={shopCoords.lat} centerLng={shopCoords.lng} zoom={computedZoom} />
        <GeofenceCircleOverlay
          centerLat={shopCoords.lat}
          centerLng={shopCoords.lng}
          radiusMeters={radiusMeters}
          isInside={isUserInside}
        />

        {/* Shop Center Pin */}
        <AdvancedMarker position={{ lat: shopCoords.lat, lng: shopCoords.lng }} title={shopName}>
          <Pin background="#0F172A" glyphColor="#10B981" borderColor="#FFFFFF" />
        </AdvancedMarker>

        {/* Current Employee Device GPS Marker */}
        {userCoords && (
          <AdvancedMarker
            position={{ lat: userCoords.lat, lng: userCoords.lng }}
            title={isUserInside ? 'Your device (Inside shop geofence)' : 'Your device (Outside shop geofence)'}
          >
            <div
              className={`w-5 h-5 rounded-full border-2 border-white shadow-md ${
                isUserInside ? 'bg-emerald-600' : 'bg-red-600'
              }`}
            />
          </AdvancedMarker>
        )}

        {/* Recent Employee Check-in / Check-out Event Markers */}
        {eventPins.map((pin) => (
          <AdvancedMarker key={pin.id} position={{ lat: pin.lat, lng: pin.lng }} title={pin.label}>
            <div
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold text-white shadow-sm whitespace-nowrap ${
                pin.inside ? 'bg-emerald-700' : 'bg-red-600'
              }`}
            >
              {pin.label}
            </div>
          </AdvancedMarker>
        ))}
      </GoogleMap>
    </div>
  );
};
