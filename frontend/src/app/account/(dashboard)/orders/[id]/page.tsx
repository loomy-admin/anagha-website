import AccountOrderDetail from '@/components/AccountOrderDetail';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Order details | Anagha',
};

export default async function AccountOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <AccountOrderDetail orderId={id} />;
}
