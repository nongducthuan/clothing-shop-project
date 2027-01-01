const DEFAULT_STOREFRONT_URL = 'http://localhost:5173';

const clean = (value: string | undefined): string =>
  (value ?? '').trim().replace(/\/+$/, '');

/** Tách chuỗi nhiều origin phân tách bằng dấu phẩy, bỏ khoảng trắng / dấu `/` cuối / phần tử rỗng. */
const parseList = (value: string | undefined): string[] =>
  (value ?? '').split(',').map(clean).filter(Boolean);

/**
 * URL gốc của storefront (nơi khách quay về sau thanh toán MoMo).
 *
 * Thứ tự ưu tiên:
 * 1. Origin đầu tiên của `STOREFRONT_URL`
 * 2. `http://localhost:5173`
 */
export function getStorefrontUrl(env: NodeJS.ProcessEnv = process.env): string {
  return parseList(env.STOREFRONT_URL)[0] || DEFAULT_STOREFRONT_URL;
}

/**
 * URL gốc của trang admin. Trả về chuỗi rỗng nếu chưa cấu hình
 * (không có default vì backend hiện không tạo link nào trỏ về admin).
 *
 */
export function getAdminUrl(env: NodeJS.ProcessEnv = process.env): string {
  return parseList(env.ADMIN_URL)[0] || '';
}

/**
 * Toàn bộ origin frontend được phép qua CORS / Socket.io:
 * `STOREFRONT_URL` + `ADMIN_URL`, đã khử trùng lặp.
 * Mỗi biến có thể chứa nhiều origin phân tách bằng dấu phẩy (VD thêm domain preview).
 */
export function getAllowedFrontendOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...new Set([...parseList(env.STOREFRONT_URL), ...parseList(env.ADMIN_URL)])];
}
