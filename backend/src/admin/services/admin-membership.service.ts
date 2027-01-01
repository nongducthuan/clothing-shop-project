import { BadRequestException, HttpException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { getErrorMessage } from '../../utils/errorMessage';
import type { MembershipPayload } from './admin-catalog.types';

@Injectable()
export class AdminMembershipService {
  constructor(private readonly prisma: PrismaService) {}

  private async recalculateUserMemberships(tx: Prisma.TransactionClient) {
    const activeTiers = await tx.membership.findMany({
      where: { is_active: true },
      orderBy: [{ min_spending: 'desc' }, { id: 'asc' }],
    });

    if (activeTiers.length === 0) {
      await tx.user.updateMany({
        where: { membership_id: { not: null } },
        data: { membership_id: null },
      });
      return;
    }

    let upperBound: Prisma.Decimal | number | null = null;
    for (const tier of activeTiers) {
      const totalSpentFilter: Prisma.DecimalFilter<'User'> = upperBound === null
        ? { gte: tier.min_spending }
        : { gte: tier.min_spending, lt: upperBound };
      await tx.user.updateMany({
        where: {
          total_spent: totalSpentFilter,
          OR: [
            { membership_id: null },
            { membership_id: { not: tier.id } },
          ],
        },
        data: { membership_id: tier.id },
      });
      upperBound = tier.min_spending;
    }

    const lowestTier = activeTiers[activeTiers.length - 1];
    await tx.user.updateMany({
      where: {
        total_spent: { lt: lowestTier.min_spending },
        membership_id: { not: null },
      },
      data: { membership_id: null },
    });
  }

  // B-10: validate membership fields before persisting
  private validateMembership(payload: MembershipPayload) {
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    if (!name) throw new BadRequestException({ message: 'Membership name is required' });
    const minSpending = Number(payload.min_spending);
    if (!Number.isFinite(minSpending) || minSpending < 0) {
      throw new BadRequestException({ message: 'min_spending must be a non-negative number' });
    }
    const discountPercent = Number(payload.discount_percent);
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
      throw new BadRequestException({ message: 'discount_percent must be between 0 and 100' });
    }
  }

  async getMemberships() {
    try {
      return await this.prisma.membership.findMany({
        where: { is_active: true },
        orderBy: { min_spending: 'asc' },
      });
    } catch (error) {
      console.error('Error fetching memberships:', error);
      throw new InternalServerErrorException({ message: 'Error fetching membership tiers' });
    }
  }

  private parseId(id: string): number {
    const numericId = Number(id);
    if (!Number.isSafeInteger(numericId) || numericId <= 0 || numericId > 2_147_483_647) {
      throw new BadRequestException({ message: 'Invalid membership id' });
    }
    return numericId;
  }

  private async ensureUniqueMinSpending(
    tx: Prisma.TransactionClient,
    minSpending: number,
    excludeId?: number,
  ) {
    const duplicate = await tx.membership.findFirst({
      where: {
        is_active: true,
        min_spending: minSpending,
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new BadRequestException({ message: 'A membership tier with this minimum spending already exists' });
    }
  }

  async createMembership(payload: MembershipPayload) {
    try {
      this.validateMembership(payload);
      const minSpending = Number(payload.min_spending);
      const discountPercent = Number(payload.discount_percent);
      await this.prisma.$transaction(async (tx) => {
        await this.ensureUniqueMinSpending(tx, minSpending);
        await tx.membership.create({
          data: {
            name: (payload.name as string).trim(),
            min_spending: minSpending,
            discount_percent: discountPercent,
          },
        });
        await this.recalculateUserMemberships(tx);
      });
      return { message: 'New membership tier added successfully' };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      console.error('Error adding membership:', error);
      throw new InternalServerErrorException({ message: getErrorMessage(error) });
    }
  }

  async updateMembership(id: string, payload: MembershipPayload) {
    try {
      const membershipId = this.parseId(id);
      this.validateMembership(payload);
      const minSpending = Number(payload.min_spending);
      const discountPercent = Number(payload.discount_percent);
      await this.prisma.$transaction(async (tx) => {
        await this.ensureUniqueMinSpending(tx, minSpending, membershipId);
        await tx.membership.update({
          where: { id: membershipId },
          data: {
            name: (payload.name as string).trim(),
            min_spending: minSpending,
            discount_percent: discountPercent,
          },
        });
        await this.recalculateUserMemberships(tx);
      });
      return { message: 'Membership tier updated successfully' };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException({ message: 'Membership tier not found' });
      }
      console.error('Error updating membership:', error);
      throw new InternalServerErrorException({ message: getErrorMessage(error) });
    }
  }

  async deleteMembership(id: string) {
    try {
      const membershipId = this.parseId(id);
      await this.prisma.$transaction(async (tx) => {
        await tx.membership.update({
          where: { id: membershipId },
          data: { is_active: false },
        });
        await this.recalculateUserMemberships(tx);
      });
      return { message: 'Membership tier deleted successfully' };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException({ message: 'Membership tier not found' });
      }
      console.error('Error deleting membership:', error);
      throw new InternalServerErrorException({ message: getErrorMessage(error) });
    }
  }
}
