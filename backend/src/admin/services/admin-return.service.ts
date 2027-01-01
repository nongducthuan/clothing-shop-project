import { BadRequestException, ConflictException, HttpException, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { STATUS_DISPLAY_TO_ENUM } from '../../constants/orderStatus';
import { changeOrderStatusLogicTx, isOrderServiceError } from '../../services/orderStatusService';
import { toVietnamReportDate } from '../../services/orderStatusFinancialService';
import { SocketService } from '../../socket/socket.service';

function parseOrderId(orderIdValue: string): number {
  const orderId = Number(orderIdValue);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    throw new BadRequestException({ message: 'Invalid order_id' });
  }
  return orderId;
}

@Injectable()
export class AdminReturnService {
  constructor(private readonly prisma: PrismaService, private readonly socketService: SocketService) {}

  async approveReturn(orderIdValue: string) {
    const orderId = parseOrderId(orderIdValue);
    try {
      let userIdToNotify: number | null = null;
      await this.prisma.$transaction(async (tx) => {
        const order = await tx.order.findUnique({
          where: { id: orderId },
          select: { status: true, user_id: true, items: { select: { id: true, is_gift: true, quantity: true } } },
        });
        if (!order) throw new NotFoundException({ message: 'Order not found.' });
        const orderStatus = STATUS_DISPLAY_TO_ENUM[order.status as string] ?? order.status as string;
        if (!['Delivered', 'Return_Requested'].includes(orderStatus)) throw new BadRequestException({ message: 'Only delivered orders with a pending return can be approved.' });
        const returnReq = await tx.returnRequest.findUnique({ where: { order_id: orderId }, include: { items: { include: { order_item: true } } } });
        if (returnReq && returnReq.status !== 'Pending') throw new BadRequestException({ message: 'Only a pending return request can be approved.' });
        userIdToNotify = order.user_id;
        const refundAmount = returnReq ? Number(returnReq.refund_amount) : 0;
        const hasPartialItems = !!returnReq?.items && returnReq.items.length > 0;
        const shippingRefund = returnReq ? Number(returnReq.shipping_refund ?? 0) : 0;
        if (returnReq) {
          const updated = await tx.returnRequest.updateMany({
            where: { order_id: orderId, status: 'Pending' },
            data: { status: 'Approved', admin_response: null },
          });
          if (updated.count !== 1) {
            throw new ConflictException({ message: 'The return request was just updated. Please refresh and try again.' });
          }
        } else {
          await tx.returnRequest.create({ data: { order_id: orderId, reason_code: 'Admin Approval', description: 'Manually approved by admin', status: 'Approved', admin_response: null } });
        }
        if (hasPartialItems) {
          const purchasableItems = (order.items ?? []).filter((it) => !it.is_gift);
          const isFullReturn = purchasableItems.length > 0 && purchasableItems.every((it) => {
            const reqItem = returnReq!.items.find((ri) => ri.order_item_id === it.id);
            return reqItem !== undefined && reqItem.return_quantity === it.quantity;
          });
          await changeOrderStatusLogicTx(tx, orderId, 'Return_Approved', {
            expectedStatuses: [orderStatus],
            partial: {
              returnItems: returnReq!.items.map((item) => ({ size_id: item.order_item.size_id, return_quantity: item.return_quantity })),
              refundAmount: refundAmount + shippingRefund,
              isFullReturn,
            },
          });
        } else {
          await changeOrderStatusLogicTx(tx, orderId, 'Return_Approved', { expectedStatuses: [orderStatus] });
        }
      });
      if (userIdToNotify) {
        await this.socketService.sendNotification(userIdToNotify,
          `Yêu cầu trả hàng #${orderId} được duyệt`,
          'Yêu cầu trả hàng của bạn đã được admin duyệt thành công.',
          `Return request #${orderId} approved`,
          'Your return request has been successfully approved by admin.',
          'customer_notification', { orderId });
      }
      return { message: 'Return request approved successfully!' };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isOrderServiceError(error)) throw new HttpException({ message: error.message }, error.httpStatus);
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        throw new ConflictException({ message: 'The return request was just updated. Please refresh and try again.' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: error instanceof Error ? error.message : 'Server Error' });
    }
  }

  async undoApproveReturn(orderIdValue: string, body: { stock_returned?: boolean; money_refunded?: boolean }, adminId?: number) {
    const orderId = parseOrderId(orderIdValue);
    const { stock_returned = true, money_refunded = true } = body ?? {};
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
        if (!order) throw new NotFoundException({ message: 'Order not found.' });
        const oldEnum = STATUS_DISPLAY_TO_ENUM[order.status as string] ?? order.status as string;
        if (oldEnum !== 'Return_Approved') throw new BadRequestException({ message: `Only a Return Approved order can be un-approved (current: "${order.status}").` });
        const returnReq = await tx.returnRequest.findUnique({
          where: { order_id: orderId },
          include: { items: { include: { order_item: true } }, order: { select: { user_id: true } } },
        });
        const hasPartialItems = !!returnReq?.items && returnReq.items.length > 0;
        const refundAmount = returnReq ? Number(returnReq.refund_amount) : 0;
        const shippingRefund = returnReq ? Number(returnReq.shipping_refund ?? 0) : 0;
        const restoreAmount = hasPartialItems ? refundAmount + shippingRefund : Number(order.total_price);

        if (!stock_returned) {
          const toDeduct: { size_id: number | null; qty: number }[] = hasPartialItems
            ? returnReq!.items.map((item) => ({ size_id: item.order_item.size_id, qty: item.return_quantity }))
            : order.items.map((item) => ({ size_id: item.size_id, qty: item.quantity }));
          for (const deduction of toDeduct) {
            if (!deduction.size_id) continue;
            const result = await tx.productSize.updateMany({
              where: { id: deduction.size_id, stock: { gte: deduction.qty } },
              data: { stock: { decrement: deduction.qty } },
            });
            if (result.count !== 1) throw new ConflictException({ message: `Insufficient stock for product (size_id=${deduction.size_id})` });
          }
        }

        const purchasableItems = (order.items ?? []).filter((it) => !it.is_gift);
        const isFullReturn = !hasPartialItems || (
          purchasableItems.length > 0 && purchasableItems.every((it) => {
            const reqItem = returnReq!.items.find((ri) => ri.order_item_id === it.id);
            return reqItem !== undefined && reqItem.return_quantity === it.quantity;
          })
        );

        const revenueDate = toVietnamReportDate(order.delivered_at ? new Date(order.delivered_at) : new Date());
        const revenuePayload: Prisma.RevenueUpdateInput = {
          total_sales: { increment: Math.max(0, restoreAmount) },
          ...(isFullReturn ? { total_orders: { increment: 1 } } : {}),
        };
        const existingRevenue = await tx.revenue.findUnique({ where: { report_date: revenueDate } });
        if (existingRevenue) await tx.revenue.update({ where: { report_date: revenueDate }, data: revenuePayload });
        else await tx.revenue.create({ data: { report_date: revenueDate, total_sales: Math.max(0, restoreAmount), total_orders: isFullReturn ? 1 : 0 } });

        if (order.user_id && restoreAmount > 0) {
          const updatedUser = await tx.user.update({
            where: { id: order.user_id },
            data: { total_spent: { increment: restoreAmount } },
            select: { total_spent: true },
          });
          if (updatedUser) {
            const effectiveTotalSpent = Math.max(0, Number(updatedUser.total_spent));
            const tier = await tx.membership.findFirst({ where: { min_spending: { lte: effectiveTotalSpent }, is_active: true }, orderBy: { min_spending: 'desc' } });
            await tx.user.update({ where: { id: order.user_id }, data: { membership_id: tier?.id ?? null } });
          }
        }

        await changeOrderStatusLogicTx(tx, orderId, 'Return_Requested', {
          isUndo: true,
          skipFinancial: true,
          skipStock: true,
          expectedStatuses: ['Return_Approved'],
        });
        if (returnReq) {
          const updatedReq = await tx.returnRequest.updateMany({
            where: { order_id: orderId, status: 'Approved' },
            data: { status: 'Pending', admin_response: null },
          });
          if (updatedReq.count !== 1) {
            throw new ConflictException({ message: 'The return request was just updated. Please refresh and try again.' });
          }
        }

        let paymentRestored = false;
        if (!money_refunded && order.payment_status === 'Refunded') {
          const restored = await tx.order.updateMany({
            where: { id: orderId, payment_status: 'Refunded' },
            data: { payment_status: 'Paid' },
          });
          if (restored.count !== 1) {
            throw new ConflictException({ message: 'Payment status was just changed by another request. Please refresh.' });
          }
          await tx.paymentStatusLog.create({
            data: { order_id: orderId, from_status: 'Refunded', to_status: 'Paid', changed_by: adminId ?? null, note: 'Undo approve: money not yet refunded' },
          });
          paymentRestored = true;
        }
        return { restoreAmount, hasPartialItems, paymentRestored };
      });
      return { message: 'Return approval undone. Order is back to Return Requested.', ...result };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isOrderServiceError(error)) throw new HttpException({ message: error.message }, error.httpStatus);
      console.error(error);
      throw new InternalServerErrorException({ message: error instanceof Error ? error.message : 'Server Error' });
    }
  }

  async rejectReturn(orderIdValue: string, adminNote?: string) {
    const orderId = parseOrderId(orderIdValue);
    try {
      await this.prisma.$transaction(async (tx) => {
        const current = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } });
        if (!current) throw new NotFoundException({ message: 'Order not found.' });
        const currentEnum = STATUS_DISPLAY_TO_ENUM[current.status as string] ?? current.status as string;
        const rejectFromDelivered = currentEnum === 'Delivered';
        if (!rejectFromDelivered && currentEnum !== 'Return_Requested') throw new BadRequestException({ message: 'Only delivered orders with a pending return can be rejected.' });
        const existing = await tx.returnRequest.findUnique({ where: { order_id: orderId } });
        if (existing && existing.status !== 'Pending') throw new BadRequestException({ message: 'Only a pending return request can be rejected.' });
        if (existing) {
          const updated = await tx.returnRequest.updateMany({
            where: { order_id: orderId, status: 'Pending' },
            data: { status: 'Rejected', admin_response: adminNote },
          });
          if (updated.count !== 1) {
            throw new ConflictException({ message: 'The return request was just updated. Please refresh and try again.' });
          }
        } else {
          await tx.returnRequest.create({ data: { order_id: orderId, reason_code: 'Admin Rejection', description: 'Manually rejected by admin', status: 'Rejected', admin_response: adminNote || 'Rejected by admin' } });
        }
        await changeOrderStatusLogicTx(
          tx,
          orderId,
          'Return_Rejected',
          rejectFromDelivered
            ? { skipFinancial: true, expectedStatuses: [currentEnum] }
            : { expectedStatuses: [currentEnum] },
        );
      });
      return { message: 'Return request rejected successfully.' };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isOrderServiceError(error)) throw new HttpException({ message: error.message }, error.httpStatus);
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        throw new ConflictException({ message: 'The return request was just updated. Please refresh and try again.' });
      }
      console.error(error);
      throw new InternalServerErrorException({ message: 'Failed to reject return request', error: error instanceof Error ? error.message : String(error) });
    }
  }
}
