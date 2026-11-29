import API from "./axios";

export const fetchPartners = async () => {
  const { data } = await API.get("/partners");
  return data;
};

export const adminFetchPartners = async () => {
  const { data } = await API.get("/admin/partners");
  return data;
};

export const adminCreatePartner = async (formData) => {
  const { data } = await API.post("/admin/partners", formData);
  return data;
};

export const adminUpdatePartner = async (id, formData) => {
  const { data } = await API.put(`/admin/partners/${id}`, formData);
  return data;
};

export const adminDeletePartner = async (id) => {
  const { data } = await API.delete(`/admin/partners/${id}`);
  return data;
};
