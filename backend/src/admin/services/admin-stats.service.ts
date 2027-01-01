import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

type SqlNumeric = Prisma.Decimal | bigint | number | string | null;

interface SummaryRow {
    weeklyOrders: bigint | number;
    weeklyRevenue: SqlNumeric;
    weeklyProfit: SqlNumeric;
    productsSoldWeek: bigint | number | null;
    monthlyOrders: bigint | number;
    monthlyRevenue: SqlNumeric;
    monthlyProfit: SqlNumeric;
    productsSoldMonth: bigint | number | null;
}

interface Revenue7DaysRow {
    full_date: Date;
    day: string;
    revenue: SqlNumeric;
    profit: SqlNumeric;
}

interface OrderStatusRow {
    status: string;
    quantity: bigint | number;
}

interface RevenueMonthRow {
    month_label: string;
    revenue: SqlNumeric;
    profit: SqlNumeric;
}

interface CategoryStatsRow {
    category_name: string;
    category_name_vi: string | null;
    category_name_en: string | null;
    total_sold: bigint | number | null;
    total_revenue: SqlNumeric;
}

interface CountRow {
    reason?: string | null;
    status?: string;
    quantity: bigint | number;
}

interface DashboardRow {
    totalStock: bigint | number | null;
    orders: bigint | number;
    categoriesCount: bigint | number;
    banners: bigint | number;
    activeSales: bigint | number;
    activeVouchers: bigint | number;
    activePromotions: bigint | number;
    users: bigint | number;
}

const bigintReplacer = (_key: string, value: unknown): unknown =>
    typeof value === 'bigint' ? Number(value) : value;

const formatBigInt = <T>(obj: T): T =>
    JSON.parse(JSON.stringify(obj, bigintReplacer)) as T;

@Injectable()
export class AdminStatsService {
  constructor(private readonly prisma: PrismaService) {}

  async getAdminStats(): Promise<Record<string, unknown>> {
    try {
        // Only approved returns reduce recognized product revenue/quantity.
        // Keep the aggregation at order-item grain to avoid multiplying rows.
        const approvedReturnsJoin = Prisma.sql`
            LEFT JOIN (
                SELECT
                    rri.order_item_id,
                    SUM(rri.return_quantity) AS returned_quantity,
                    SUM(rri.refund_amount) AS returned_amount
                FROM return_request_items rri
                JOIN return_requests rr ON rr.id = rri.return_request_id AND rr.status = 'Approved'
                GROUP BY rri.order_item_id
            ) returned ON returned.order_item_id = oi.id
        `;
        const approvedReturnOrdersJoin = Prisma.sql`
            LEFT JOIN (
                SELECT rr.order_id, COUNT(rri.id) AS returned_item_count
                FROM return_requests rr
                LEFT JOIN return_request_items rri ON rri.return_request_id = rr.id
                WHERE rr.status = 'Approved'
                GROUP BY rr.order_id
            ) approved_return_order ON approved_return_order.order_id = o.id
        `;
        const orderReturnQtyJoin = Prisma.sql`
            LEFT JOIN (
                SELECT
                    oi2.order_id,
                    SUM(CASE WHEN oi2.is_gift IS FALSE THEN oi2.quantity ELSE 0 END) AS ordered_qty,
                    SUM(CASE WHEN oi2.is_gift IS FALSE THEN COALESCE(r2.returned_quantity, 0) ELSE 0 END) AS returned_qty
                FROM order_items oi2
                LEFT JOIN (
                    SELECT rri.order_item_id, SUM(rri.return_quantity) AS returned_quantity
                    FROM return_request_items rri
                    JOIN return_requests rr ON rr.id = rri.return_request_id AND rr.status = 'Approved'
                    GROUP BY rri.order_item_id
                ) r2 ON r2.order_item_id = oi2.id
                GROUP BY oi2.order_id
            ) order_return_qty ON order_return_qty.order_id = o.id
        `;
        const fullManualReturn = Prisma.sql`(o.status = 'Return Approved' AND COALESCE(approved_return_order.returned_item_count, 0) = 0)`;
        const recognizedOrderCondition = Prisma.sql`(o.status IN ('Delivered','Return Requested','Return Rejected') OR (o.status = 'Return Approved' AND COALESCE(approved_return_order.returned_item_count, 0) > 0 AND COALESCE(order_return_qty.ordered_qty, 0) > COALESCE(order_return_qty.returned_qty, 0)))`;
        const netItemRevenue = Prisma.sql`CASE WHEN ${fullManualReturn} THEN 0 ELSE GREATEST(0, COALESCE(oi.payable_amount, oi.price * oi.quantity) - COALESCE(returned.returned_amount, 0)) END`;
        const retainedQuantity = Prisma.sql`CASE WHEN ${fullManualReturn} THEN 0 ELSE (oi.quantity - COALESCE(returned.returned_quantity, 0)) END`;
        // Prisma stores DateTime as UTC timestamp without time zone; bucket by Vietnam local date of delivery.
        const orderDateExpr = Prisma.sql`(COALESCE(o.delivered_at, o.created_at) AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;
        const todayExpr = Prisma.sql`(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

        // Quy uoc bao cao: chi chot so lieu den HET NGAY HOM QUA.
        // Ngay hom nay chua tron 24h (don co the them/sua/huy) nen khong dua vao
        // summary 7/30 ngay va chart ngay -> tranh so nhay lien tuc trong ngay.
        // Vi vay summary 7 ngay = 7 ngay da chot gan nhat (hom qua - 6 ... hom qua),
        // summary 30 ngay = 30 ngay da chot gan nhat (hom qua - 29 ... hom qua).
        const summarySql = Prisma.sql`
            SELECT
                COUNT(DISTINCT CASE WHEN ${orderDateExpr} BETWEEN (${todayExpr} - INTERVAL '7 days')::date AND (${todayExpr} - INTERVAL '1 day')::date AND ${recognizedOrderCondition} THEN o.id END) AS "weeklyOrders",
                SUM(CASE WHEN ${orderDateExpr} BETWEEN (${todayExpr} - INTERVAL '7 days')::date AND (${todayExpr} - INTERVAL '1 day')::date AND o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved') THEN ${netItemRevenue} ELSE 0 END) AS "weeklyRevenue",
                SUM(CASE WHEN ${orderDateExpr} BETWEEN (${todayExpr} - INTERVAL '7 days')::date AND (${todayExpr} - INTERVAL '1 day')::date AND o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved') THEN ${netItemRevenue} - (COALESCE(oi.import_price_snapshot, p.import_price) * ${retainedQuantity}) ELSE 0 END) AS "weeklyProfit",
                SUM(CASE WHEN ${orderDateExpr} BETWEEN (${todayExpr} - INTERVAL '7 days')::date AND (${todayExpr} - INTERVAL '1 day')::date AND o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved') THEN ${retainedQuantity} ELSE 0 END) AS "productsSoldWeek",

                COUNT(DISTINCT CASE WHEN ${orderDateExpr} BETWEEN (${todayExpr} - INTERVAL '30 days')::date AND (${todayExpr} - INTERVAL '1 day')::date AND ${recognizedOrderCondition} THEN o.id END) AS "monthlyOrders",
                SUM(CASE WHEN ${orderDateExpr} BETWEEN (${todayExpr} - INTERVAL '30 days')::date AND (${todayExpr} - INTERVAL '1 day')::date AND o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved') THEN ${netItemRevenue} ELSE 0 END) AS "monthlyRevenue",
                SUM(CASE WHEN ${orderDateExpr} BETWEEN (${todayExpr} - INTERVAL '30 days')::date AND (${todayExpr} - INTERVAL '1 day')::date AND o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved') THEN ${netItemRevenue} - (COALESCE(oi.import_price_snapshot, p.import_price) * ${retainedQuantity}) ELSE 0 END) AS "monthlyProfit",
                SUM(CASE WHEN ${orderDateExpr} BETWEEN (${todayExpr} - INTERVAL '30 days')::date AND (${todayExpr} - INTERVAL '1 day')::date AND o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved') THEN ${retainedQuantity} ELSE 0 END) AS "productsSoldMonth"
            FROM orders o
            LEFT JOIN order_items oi ON o.id = oi.order_id
            LEFT JOIN products p ON oi.product_id = p.id
            ${approvedReturnsJoin}
            ${approvedReturnOrdersJoin}
            ${orderReturnQtyJoin}
        `;
        const summary = await this.prisma.$queryRaw<SummaryRow[]>(summarySql);

        const revenue7DaysSql = Prisma.sql`
            SELECT
                d.full_date,
                (CASE EXTRACT(ISODOW FROM d.full_date)::int
                    WHEN 1 THEN 'T2'
                    WHEN 2 THEN 'T3'
                    WHEN 3 THEN 'T4'
                    WHEN 4 THEN 'T5'
                    WHEN 5 THEN 'T6'
                    WHEN 6 THEN 'T7'
                    WHEN 7 THEN 'CN'
                END) || ' (' || TO_CHAR(d.full_date, 'DD/MM') || ')' AS day,
                COALESCE(SUM(${netItemRevenue}), 0) AS revenue,
                COALESCE(SUM(${netItemRevenue} - (COALESCE(oi.import_price_snapshot, p.import_price) * ${retainedQuantity})), 0) AS profit
            FROM (
                SELECT generate_series(
                    ${todayExpr} - INTERVAL '7 days',
                    ${todayExpr} - INTERVAL '1 day',
                    INTERVAL '1 day'
                )::date AS full_date
            ) AS d
            LEFT JOIN orders o ON ${orderDateExpr} = d.full_date AND o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved')
            LEFT JOIN order_items oi ON o.id = oi.order_id
            LEFT JOIN products p ON oi.product_id = p.id
            ${approvedReturnsJoin}
            ${approvedReturnOrdersJoin}
            GROUP BY d.full_date
            ORDER BY d.full_date ASC
        `;
        const revenue7Days = await this.prisma.$queryRaw<Revenue7DaysRow[]>(revenue7DaysSql);

        const orderStatusSql = Prisma.sql`SELECT status, COUNT(*) as quantity FROM orders GROUP BY status`;
        const orderStatus = await this.prisma.$queryRaw<OrderStatusRow[]>(orderStatusSql);

        const revenueMonthsSql = Prisma.sql`
            SELECT
                TO_CHAR(m.month_date, 'MM/YY') AS month_label,
                COALESCE(SUM(${netItemRevenue}), 0) AS revenue,
                COALESCE(SUM(${netItemRevenue} - (COALESCE(oi.import_price_snapshot, p.import_price) * ${retainedQuantity})), 0) AS profit
            FROM (
                SELECT generate_series(
                    date_trunc('month', ${todayExpr}) - INTERVAL '11 months',
                    date_trunc('month', ${todayExpr}),
                    INTERVAL '1 month'
                )::date AS month_date
            ) AS m
            LEFT JOIN orders o ON ${orderDateExpr} >= m.month_date
                AND ${orderDateExpr} < (m.month_date + INTERVAL '1 month')
                AND o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved')
            LEFT JOIN order_items oi ON o.id = oi.order_id
            LEFT JOIN products p ON oi.product_id = p.id
            ${approvedReturnsJoin}
            ${approvedReturnOrdersJoin}
            GROUP BY m.month_date
            ORDER BY m.month_date ASC
        `;
        const revenueMonths = await this.prisma.$queryRaw<RevenueMonthRow[]>(revenueMonthsSql);

        const categoryStatsSql = Prisma.sql`
            SELECT
                c.name AS category_name,
                c.name_vi AS category_name_vi,
                c.name_en AS category_name_en,
                SUM(${retainedQuantity}) AS total_sold,
                SUM(${netItemRevenue}) AS total_revenue
            FROM order_items oi
            JOIN orders o ON oi.order_id = o.id
            JOIN products p ON oi.product_id = p.id
            JOIN categories c ON p.category_id = c.id
            ${approvedReturnsJoin}
            ${approvedReturnOrdersJoin}
            WHERE o.status IN ('Delivered','Return Requested','Return Rejected','Return Approved')
            GROUP BY c.id, c.name, c.name_vi, c.name_en
            ORDER BY total_revenue DESC;
        `;
        const categoryStats = await this.prisma.$queryRaw<CategoryStatsRow[]>(categoryStatsSql);

        const returnReasonsSql = Prisma.sql`SELECT reason_code AS reason, COUNT(*) AS quantity FROM return_requests GROUP BY reason_code`;
        const returnReasons = await this.prisma.$queryRaw<CountRow[]>(returnReasonsSql);

        const returnStatusSql = Prisma.sql`SELECT status, COUNT(*) as quantity FROM return_requests GROUP BY status`;
        const returnStatuses = await this.prisma.$queryRaw<CountRow[]>(returnStatusSql);

        // 8 o so lieu tren Dashboard admin: dem bang SQL ngay tai DB thay vi keo
        // toan bo danh sach ve client. Danh sach orders bi phan trang 50/trang va
        // products/categories con phai build anh preview => dem o client vua nang
        // vua sai khi du lieu lon. Cac dieu kien loc giu DUNG nhu cac man quan ly:
        // products/categories chi tinh ban ghi is_active, promotions loai ban ghi
        // da xoa mem (is_active) va chi tinh status = 'active'.
        const dashboardSql = Prisma.sql`
            SELECT
                (SELECT COALESCE(SUM(ps.stock), 0)
                   FROM product_sizes ps
                   JOIN product_colors pc ON ps.color_id = pc.id
                   JOIN products p ON pc.product_id = p.id
                  WHERE p.is_active IS TRUE) AS "totalStock",
                (SELECT COUNT(*) FROM orders) AS orders,
                (SELECT COUNT(*) FROM categories WHERE is_active IS TRUE) AS "categoriesCount",
                (SELECT COUNT(*) FROM banners) AS banners,
                (SELECT COUNT(*) FROM sales WHERE status IS TRUE) AS "activeSales",
                (SELECT COUNT(*) FROM vouchers WHERE status IS TRUE) AS "activeVouchers",
                (SELECT COUNT(*) FROM buy_x_get_y_promotions WHERE status = 'active' AND is_active IS TRUE) AS "activePromotions",
                (SELECT COUNT(*) FROM users) AS users
        `;
        const dashboard = await this.prisma.$queryRaw<DashboardRow[]>(dashboardSql);

        return {
            ...formatBigInt(summary[0] || {}),
            dashboard: formatBigInt(dashboard[0] || {}),
            revenue7Days: formatBigInt(revenue7Days),
            orderStatus: formatBigInt(orderStatus),
            revenueMonths: formatBigInt(revenueMonths),
            categoryStats: formatBigInt(categoryStats),
            returnStatuses: formatBigInt(returnStatuses),
            returnReasons: formatBigInt(returnReasons)
        };
    } catch (err) {
        console.error("Error fetching stats:", err);
        throw new InternalServerErrorException({ message: "Server error fetching statistics" });
    }
  }
}
