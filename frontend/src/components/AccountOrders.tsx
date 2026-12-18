'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { fetchMe, type WebsiteCustomer } from '@/lib/auth';
import { fetchMyOrders, orderLineItems, publicOrderId, type CheckoutSession } from '@/lib/checkout';
import { formatDisplayPrice } from '@/lib/erpCatalog';
import { formatOrderDate, orderStatusLabel } from '@/lib/orderStatus';
import { publishAccountWhatsAppContext } from '@/lib/whatsappHelp';

const STATUS_CLASS: Record<string, string> = {
  pending_confirmation: 'text-amber-700',
  paid: 'text-emerald-700',
  packed: 'text-blue-700',
  shipped: 'text-[#032C5E]',
  out_for_delivery: 'text-[#032C5E]',
  delivered: 'text-emerald-600',
  cancelled: 'text-rose-700',
};

export default function AccountOrders() {
  const router = useRouter();
  const [customer, setCustomer] = useState<WebsiteCustomer | null>(null);
  const [orders, setOrders] = useState<CheckoutSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const me = await fetchMe();
        if (cancelled) return;
        if (!me) {
          router.replace(`/account/login?next=${encodeURIComponent('/account/orders')}`);
          return;
        }
        setCustomer(me);
        const rows = await fetchMyOrders();
        if (cancelled) return;
        setOrders(rows);
        publishAccountWhatsAppContext({
          pathname: '/account/orders',
          customer: me,
          orders: rows,
          focusedOrder: null,
        });
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load orders');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center text-sm text-gray-500">
        Loading your orders…
      </div>
    );
  }

  if (!customer) return null;

  return (
    <div className="w-full">
      <div className="mb-6 flex items-center justify-between">
        <h2 className="font-domine text-xl text-[#032C5E] font-bold">Order History</h2>
      </div>

      {error ? (
        <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded px-3 py-2 mb-6">
          {error}
        </p>
      ) : null}

      {!orders.length ? (
        <div className="border border-gray-100 rounded-xl bg-white p-8 text-center">
          <h2 className="font-domine text-xl text-[#032C5E] mb-2">No purchases yet</h2>
          <p className="text-sm text-gray-500 mb-6">
            When you complete a payment, your store bills will appear here.
          </p>
          <Link
            href="/jewellery"
            className="inline-flex bg-[#032C5E] text-white text-xs font-bold uppercase tracking-widest px-8 py-3 rounded-full"
          >
            Shop jewellery
          </Link>
        </div>
      ) : (
        <ul className="space-y-4">
          {orders.map((order) => {
            const lines = orderLineItems(order);
            const orderId = publicOrderId(order);
            return (
              <li key={order.id}>
                <Link
                  href={`/account/orders/${order.id}`}
                  className="block border border-gray-100 rounded-xl bg-white p-5 hover:border-[#032C5E]/20 transition-colors"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                    <div>
                      <p className={`text-[11px] uppercase tracking-widest font-bold ${STATUS_CLASS[order.status] || 'text-gray-600'}`}>
                        {orderStatusLabel(order.status)}
                      </p>
                      <p className="text-sm font-semibold text-[#032C5E] mt-1">Order {orderId}</p>
                      <p className="text-sm text-gray-500 mt-1">{formatOrderDate(order.created_at)}</p>
                    </div>
                    <p className="text-lg font-bold text-[#222]">
                      {formatDisplayPrice(order.amount)}
                    </p>
                  </div>
                  <div className="text-sm text-[#222]">
                    {lines.length ? (
                      <ul className="space-y-1">
                        {lines.map((item) => (
                          <li key={`${order.id}-${item.tag_number}`} className="font-medium">
                            {item.name}
                            {item.tag_number ? (
                              <span className="text-gray-500 font-normal"> · Tag {item.tag_number}</span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-gray-500">Jewellery purchase</span>
                    )}
                  </div>
                  <p className="mt-4 text-[11px] font-bold uppercase tracking-widest text-[#032C5E]">
                    View order details
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
