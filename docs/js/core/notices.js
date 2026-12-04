// Customer notice drafts (S-05). Fixed English template only for v1: no free
// text is generated, and nothing is sent. (Arabic template dropped by the
// lead: nobody on the team can verify it.)

export const NOTICE_TEMPLATE_EN =
  'Dear {customer}, a production change at Corniche Arena affects your booking {order}. ' +
  'Your party of {party} has new seats together: {seats} ({tier}{upgrade}). ' +
  'Your original tickets stay valid until the new tickets are issued. No action is needed.';

const TIER_NAME = { PLAT: 'Platinum', GOLD: 'Gold', SILVER: 'Silver' };

export function noticeFor(o) {
  const upgrade = o.upgraded ? ', upgraded at no extra cost' : '';
  return NOTICE_TEMPLATE_EN
    .replace('{customer}', o.customer)
    .replace('{order}', o.order)
    .replace('{party}', String(o.party))
    .replace('{seats}', o.newSeats.join(', '))
    .replace('{tier}', TIER_NAME[o.newTier] ?? o.newTier)
    .replace('{upgrade}', upgrade);
}
