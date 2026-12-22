import type { Channel, Product } from "@/lib/types";

/** Sample ads for "Try an example". Each breaks several rules on purpose. */
export type Example = {
  label: string;
  title: string;
  product: Product;
  channel: Channel;
  audience: string;
  placement: string;
  text: string;
};

export const EXAMPLES: Example[] = [
  {
    label: "Sample personal loan ad",
    title: "Sample: weekend loan post",
    product: "personal_loan",
    channel: "social",
    audience: "Adults carrying card balances",
    placement: "Facebook feed",
    text: "Money worries? Gone by Friday. Get up to $40,000 with guaranteed approval and no credit check. Rates from just 5.99%. Borrow $10,000 for only $199 a month and save thousands. Only 20 spots left, so apply tonight!",
  },
  {
    label: "Sample credit card ad",
    title: "Sample: card launch email",
    product: "credit_card",
    channel: "email",
    audience: "People on the newsletter list",
    placement: "January newsletter",
    text: "You're pre-approved! Pay 0% and no interest for 18 months with the card that has no annual fee and no hidden fees. Checking won't affect your credit score. This offer expires at midnight. Apply now.",
  },
  {
    label: "Sample mortgage ad",
    title: "Sample: first home banner",
    product: "mortgage_prequal",
    channel: "display",
    audience: "First-time home buyers",
    placement: "Home listing site, sidebar",
    text: "Get pre-approved in 60 seconds through the new government home relief program. The lowest rates in America, fixed at 3.5%. Perfect for young professionals.",
  },
];
