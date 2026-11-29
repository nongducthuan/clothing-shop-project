export interface SharedConfig {
  apiUrl: string;
  imageUrl: string;
  socketUrl: string;
  /** Tiền tố đường dẫn của app (để trống nếu app chạy ở root). Để trống nếu app chạy ở root. */
  basePath?: string;
  /** Cổng đăng nhập của app: 'admin' chỉ cho role admin; mặc định 'storefront' không cho admin. */
  authScope?: "storefront" | "admin";
}

let cfg: SharedConfig | null = null;

export const configureShared = (c: SharedConfig): void => {
  cfg = c;
};

export const getConfig = (): SharedConfig => {
  if (!cfg) {
    return {
      apiUrl: "http://localhost:5000/api",
      imageUrl: "http://localhost:5000",
      socketUrl: "http://localhost:5000",
    };
  }
  return cfg;
};
