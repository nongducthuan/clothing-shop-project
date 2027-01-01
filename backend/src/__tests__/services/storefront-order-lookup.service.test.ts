import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { createHmac } from 'crypto';
import { StorefrontOrderLookupService } from '../../storefront/services/storefront-order-lookup.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { sendOtpEmail } from '../../utils/emailService';

jest.mock('../../utils/emailService', () => ({
  sendOtpEmail: jest.fn(),
}));

const sendOtpEmailMock = sendOtpEmail as jest.MockedFunction<typeof sendOtpEmail>;

const prismaMock = {
  otp: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  order: {
    findMany: jest.fn(),
  },
  $transaction: jest.fn(),
};

const service = new StorefrontOrderLookupService(prismaMock as unknown as PrismaService);

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret-for-otp';
});

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
});

describe('StorefrontOrderLookupService', () => {
  it('deletes the created OTP when email delivery fails so the user is not locked out', async () => {
    prismaMock.otp.findFirst.mockResolvedValue(null);
    prismaMock.otp.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.otp.create.mockResolvedValue({ id: 77 });
    sendOtpEmailMock.mockResolvedValue({ success: false, error: 'SMTP down' });

    await expect(service.sendOtp('user@example.com')).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(prismaMock.otp.deleteMany).toHaveBeenCalledWith({ where: { id: 77 } });
  });

  it('consumes the OTP before fetching orders so concurrent verify requests cannot replay it', async () => {
    const code = '123456';
    const hash = createHmac('sha256', process.env.JWT_SECRET as string).update(code).digest('hex');
    prismaMock.otp.findFirst.mockResolvedValue({
      id: 55,
      email: 'user@example.com',
      code: hash,
      failed_attempts: 0,
      expires_at: new Date(Date.now() + 60_000),
    });
    prismaMock.otp.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.verifyOtp('user@example.com', code)).rejects.toBeInstanceOf(BadRequestException);

    expect(prismaMock.otp.deleteMany).toHaveBeenCalledWith({ where: { id: 55, code: hash } });
    expect(prismaMock.order.findMany).not.toHaveBeenCalled();
  });
});
