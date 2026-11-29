import { useCallback, useEffect, useMemo, useState } from "react";
import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import CollapsibleSection from "./CollapsibleSection";
import SectionSkeleton from "./SectionSkeleton";
import PartnerFormModal from "./PartnerFormModal";
import {
  adminFetchPartners,
  adminDeletePartner,
} from "../../api/partners";

export default function PartnersSection() {
  const { t } = useTranslation();
  const [partners, setPartners] = useState([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPartner, setEditingPartner] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const loadPartners = useCallback(async () => {
    try {
      setLoading(true);
      const result = await adminFetchPartners();
      setPartners(result.partners || []);
    } catch (err) {
      console.error("Failed to load partners:", err);
      toast.error(t("partners_load_failed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadPartners();
  }, [loadPartners]);

  const stats = useMemo(() => {
    return {
      total: partners.length,
      active: partners.filter((partner) => partner.isActive).length,
      inactive: partners.filter((partner) => !partner.isActive).length,
    };
  }, [partners]);

  const openCreate = () => {
    setEditingPartner(null);
    setModalOpen(true);
  };

  const openEdit = (partner) => {
    setEditingPartner(partner);
    setModalOpen(true);
  };

  const handleSaved = () => {
    loadPartners();
  };

  const handleDelete = async (partner) => {
    if (!window.confirm(t("partner_delete_confirm", { name: partner.name }))) return;

    try {
      setDeletingId(partner._id);
      await adminDeletePartner(partner._id);
      toast.success(t("partner_deleted"));
      loadPartners();
    } catch (err) {
      toast.error(err.response?.data?.message || t("partner_delete_failed"));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <CollapsibleSection title={t("partners_admin_title")}>
      <div className="flex justify-between items-center mb-3 gap-2">
        <button
          onClick={loadPartners}
          className="btn btn-xs btn-ghost text-caribbean"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
        <button
          onClick={openCreate}
          className="btn btn-xs bg-caribbean text-white border-none hover:bg-tufts"
        >
          <Plus className="w-4 h-4" /> {t("partner_add")}
        </button>
      </div>

      {stats.total > 0 && (
        <div className="grid grid-cols-3 gap-2 mb-4">
          {[
            ["partner_total", stats.total],
            ["partner_active_count", stats.active],
            ["partner_inactive_count", stats.inactive],
          ].map(([key, value]) => (
            <div key={key} className="bg-alice rounded-lg p-2 text-center">
              <p className="text-lg font-bold text-caribbean">{value}</p>
              <p className="text-[10px] text-gray-500">{t(key)}</p>
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <SectionSkeleton count={3} />
      ) : partners.length === 0 ? (
        <p className="text-sm text-gray-500 text-center py-4">
          {t("partners_none")}
        </p>
      ) : (
        <div className="space-y-3 max-h-[500px] overflow-y-auto">
          {partners.map((partner) => (
            <div
              key={partner._id}
              className="border border-gray-200 rounded-xl p-3 flex gap-4"
            >
              <img
                src={partner.image}
                alt={partner.name}
                className="w-16 h-16 rounded-xl object-contain bg-white border flex-shrink-0"
              />
              <div className="text-sm flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-bold text-caribbean truncate">
                      {partner.name}
                    </h3>
                    <p className="text-tufts">{partner.title}</p>
                    {partner.website && (
                      <p className="text-gray-500 truncate">{partner.website}</p>
                    )}
                    {partner.description && (
                      <p className="text-gray-500 line-clamp-1 mt-1">
                        {partner.description}
                      </p>
                    )}
                    <p className="text-xs text-gray-400 mt-1">
                      {t("partner_sort_order")}: {partner.sortOrder}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-1 text-xs rounded text-white flex-shrink-0 ${
                      partner.isActive ? "bg-green-600" : "bg-gray-500"
                    }`}
                  >
                    {partner.isActive ? t("partner_active") : t("partner_inactive")}
                  </span>
                </div>

                <div className="flex gap-2 mt-3">
                  <button
                    onClick={() => openEdit(partner)}
                    className="btn btn-xs btn-outline border-caribbean text-caribbean hover:bg-caribbean hover:text-white"
                  >
                    <Pencil className="w-3 h-3" /> {t("edit")}
                  </button>
                  <button
                    onClick={() => handleDelete(partner)}
                    disabled={deletingId === partner._id}
                    className="btn btn-xs btn-outline border-red-500 text-red-600 hover:bg-red-500 hover:text-white disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" /> {t("delete")}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <PartnerFormModal
          partner={editingPartner}
          onClose={() => setModalOpen(false)}
          onSaved={handleSaved}
        />
      )}
    </CollapsibleSection>
  );
}
