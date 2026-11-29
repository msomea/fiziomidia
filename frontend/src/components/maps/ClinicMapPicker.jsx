import React, { useEffect, useRef, useState, useCallback } from "react";
import { MapContainer, TileLayer, Marker, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "./mapIcons";
import { LocateFixed, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";

// Default center: Dar es Salaam
const DEFAULT_CENTER = [-6.7924, 34.2081];
const DEFAULT_ZOOM = 12;
const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const isValidCoords = (coords) =>
  Array.isArray(coords) &&
  coords.length === 2 &&
  Number.isFinite(coords[0]) &&
  Number.isFinite(coords[1]) &&
  !(coords[0] === 0 && coords[1] === 0);

// Handles map click + marker drag, reports [lng, lat]
function MapInteraction({ onPick }) {
  useMapEvents({
    click(e) {
      onPick([e.latlng.lng, e.latlng.lat]);
    },
  });
  return null;
}

function Recenter({ center, zoom }) {
  const map = useMapEvents({});
  useEffect(() => {
    if (center) map.setView(center, zoom ?? map.getZoom());
  }, [center, zoom, map]);
  return null;
}

const ClinicMapPicker = ({
  value,
  onChange,
  onAddressResolved,
  height = 280,
  defaultCenter = DEFAULT_CENTER,
}) => {
  const { t } = useTranslation();
  const [geoLoading, setGeoLoading] = useState(false);
  const lastGeocodeRef = useRef(0);

  // value is [lng, lat] (GeoJSON order); Leaflet wants [lat, lng]
  const markerLatLng = isValidCoords(value) ? [value[1], value[0]] : null;
  const mapCenter = markerLatLng ?? defaultCenter;

  const handlePick = useCallback(
    (coords) => {
      onChange(coords);
      // Reverse geocode (debounced, best-effort)
      const now = Date.now();
      if (onAddressResolved && now - lastGeocodeRef.current > 1500) {
        lastGeocodeRef.current = now;
        const [lng, lat] = coords;
        fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
          { headers: { Accept: "application/json" } }
        )
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            const addr = data?.display_name;
            if (addr) onAddressResolved(addr);
          })
          .catch(() => {});
      }
    },
    [onChange, onAddressResolved]
  );

  const handleMyLocation = () => {
    if (!navigator.geolocation) {
      toast.error(t("geolocation_not_supported"));
      return;
    }
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handlePick([pos.coords.longitude, pos.coords.latitude]);
        setGeoLoading(false);
      },
      () => {
        toast.error(t("location_permission_denied"));
        setGeoLoading(false);
      },
      { timeout: 10000 }
    );
  };

  const handleClear = () => onChange([0, 0]);

  return (
    <div className="space-y-2">
      <div
        className="rounded-lg overflow-hidden border border-gray-300 relative"
        style={{ height }}
      >
        <MapContainer
          center={mapCenter}
          zoom={markerLatLng ? 16 : DEFAULT_ZOOM}
          style={{ height: "100%", width: "100%" }}
          scrollWheelZoom={true}
        >
          <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
          <MapInteraction onPick={handlePick} />
          <Recenter center={mapCenter} />
          {markerLatLng && (
            <Marker
              position={markerLatLng}
              draggable
              eventHandlers={{
                dragend(e) {
                  const ll = e.target.getLatLng();
                  handlePick([ll.lng, ll.lat]);
                },
              }}
            />
          )}
        </MapContainer>
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-gray-500">
          {isValidCoords(value)
            ? `${t("coordinates")}: ${value[1].toFixed(6)}, ${value[0].toFixed(6)}`
            : t("click_map_to_set_location")}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleMyLocation}
            disabled={geoLoading}
            className="btn btn-xs bg-caribbean text-white hover:bg-caribbean/90 gap-1"
          >
            <LocateFixed size={12} />
            {geoLoading ? t("locating") : t("use_my_location")}
          </button>
          {isValidCoords(value) && (
            <button
              type="button"
              onClick={handleClear}
              className="btn btn-xs bg-gray-200 text-gray-700 hover:bg-gray-300 gap-1"
            >
              <X size={12} />
              {t("clear_pin")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ClinicMapPicker;
