import { getAdminUrl, getAllowedFrontendOrigins, getStorefrontUrl } from '../../utils/appUrls';

const envOf = (values: Record<string, string | undefined>): NodeJS.ProcessEnv =>
  values as NodeJS.ProcessEnv;

describe('getStorefrontUrl', () => {
  it('ưu tiên STOREFRONT_URL, bỏ khoảng trắng và dấu / ở cuối', () => {
    expect(
      getStorefrontUrl(
        envOf({ STOREFRONT_URL: ' https://shop.vercel.app/ ', ADMIN_URL: 'https://admin.vercel.app' })
      )
    ).toBe('https://shop.vercel.app');
  });

  it('chỉ lấy origin đầu tiên khi STOREFRONT_URL có nhiều giá trị', () => {
    expect(
      getStorefrontUrl(envOf({ STOREFRONT_URL: 'https://shop.com, https://shop-preview.vercel.app' }))
    ).toBe('https://shop.com');
  });

  it('fallback về localhost:5173 khi không cấu hình gì', () => {
    expect(getStorefrontUrl(envOf({}))).toBe('http://localhost:5173');
    expect(getStorefrontUrl(envOf({ STOREFRONT_URL: ' , ' }))).toBe('http://localhost:5173');
  });
});

describe('getAdminUrl', () => {
  it('lấy ADMIN_URL và bỏ dấu / ở cuối', () => {
    expect(getAdminUrl(envOf({ ADMIN_URL: ' https://admin.example.com/ ' }))).toBe(
      'https://admin.example.com'
    );
  });

  it('trả về rỗng khi không cấu hình', () => {
    expect(getAdminUrl(envOf({}))).toBe('');
  });
});

describe('getAllowedFrontendOrigins', () => {
  it('gộp STOREFRONT_URL + ADMIN_URL, chuẩn hoá và khử trùng lặp', () => {
    expect(
      getAllowedFrontendOrigins(
        envOf({
          STOREFRONT_URL: 'https://shop.com/, https://shop-preview.vercel.app',
          ADMIN_URL: 'https://admin.com, https://shop.com',
        })
      )
    ).toEqual(['https://shop.com', 'https://shop-preview.vercel.app', 'https://admin.com']);
  });

  it('trả về mảng rỗng khi không cấu hình gì', () => {
    expect(getAllowedFrontendOrigins(envOf({}))).toEqual([]);
  });
});
