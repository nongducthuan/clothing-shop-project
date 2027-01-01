import API from "@shop/shared/services/apiClient";

/** Số sản phẩm mỗi trang — khớp mặc định của GET /admin/products (backend chặn tối đa 100). */
export const PAGE_SIZE = 50;

interface ApiOptions {
  headers?: Record<string, string>;
}

/** Thin wrapper backed by the shared Axios client so token refresh works on product pages too. */
export const productApi = {
  get: (endpoint: string, options: ApiOptions = {}) => API.get(endpoint, options),
  post: (endpoint: string, body: unknown, options: ApiOptions = {}) => API.post(endpoint, body, options),
  put: (endpoint: string, body: unknown, options: ApiOptions = {}) => API.put(endpoint, body, options),
  delete: (endpoint: string, options: ApiOptions = {}) => API.delete(endpoint, options),
};
