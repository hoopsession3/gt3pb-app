// WHO ANSWERS AN AI FEATURE, SAID ONCE (App Store 5.1.2(i)). The guest chat's consent and the privacy page read this, so a
// change of provider (a new model, or routing through an AI gateway to another provider) is one edit here — and the
// consent's key carries the provider, so a guest who agreed to one provider is asked again before anything goes to another.
export type AiDisclosure = { feature: string; model: string; maker: string; via?: string };

export const GUEST_CHAT: AiDisclosure = { feature: "Ask us", model: "Claude", maker: "Anthropic" };

/** "Claude, an AI model made by Anthropic" (and ", reached through <via>" when a gateway carries it). */
export const aiWho = (d: AiDisclosure): string => `${d.model}, an AI model made by ${d.maker}${d.via ? `, reached through ${d.via}` : ""}`;
/** The device's remembered yes is for this provider only. */
export const consentKey = (d: AiDisclosure): string => `gt3-ai-chat-ok:${d.maker}:${d.model}${d.via ? `:${d.via}` : ""}`.toLowerCase().replace(/\s+/g, "-");
