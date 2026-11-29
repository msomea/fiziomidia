import React from "react";
import { MapContainer, TileLayer, Marker, Popup } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "./mapIcons";
import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const isValidCoords = (coords) =>
  Array.isArray(coords) &&
  coords.length === 2 &&
  Number.isFinite(coords[0]) &&
  Number.isFinite(coords[1]) &&
  !(coords[0] === 0 && coords[1] === 0);

const ClinicMap = ({ coordinates, name, address, height = 280 }) => {
  const { t } = useTranslation();

  if (!isValidCoords(coordinates)) return null;

  const [lng, lat] = coordinates;
  const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

  return (
    <div className="rounded-lg overflow-hidden border border-gray-200">
      <MapContainer
        center={[lat, lng]}
        zoom={16}
        style={{ height, width: "100%" }}
        scrollWheelZoom={false}
      >
        <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
        <Marker position={[lat, lng]}>
          <Popup>
            <div className="text-sm">
              {name && <p className="font-semibold">{name}</p>}
              {address && <p>{address}</p>}
            </div>
          </Popup>
        </Marker>
      </MapContainer>
      <div className="flex justify-end px-3 py-2 bg-white border-t border-gray-100">
        <a
          href={directionsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-blue-600 hover:text-blue-800 flex items-center gap-1"
        >
          {t("get_directions")}
          <ExternalLink size={12} />
        </a>
      </div>
    </div>
  );
};

export default ClinicMap;
