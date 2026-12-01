import API from "./axios";

// Create a break/unavailable block
export const createAvailabilityBlock = async (data) => {
  const res = await API.post("/availability-blocks", data);
  return res.data;
};

// List blocks (optionally scoped by clinic and/or date range)
export const getAvailabilityBlocks = async (params = {}) => {
  const res = await API.get("/availability-blocks", { params });
  return res.data;
};

// Delete a block
export const deleteAvailabilityBlock = async (id) => {
  const res = await API.delete(`/availability-blocks/${id}`);
  return res.data;
};
