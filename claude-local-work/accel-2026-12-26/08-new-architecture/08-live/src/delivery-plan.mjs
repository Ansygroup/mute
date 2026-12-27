// Delivery presentation plan — original local slice, synthetic data only.
// Ansy's rule: results/files open directly for him (WhatsApp first), like
// Muse here. Never a local path alone. No real sending happens here;
// this only decides HOW a finished artifact would be presented, and
// refuses plans Ansy cannot open.

// artifact: {name, bytes, sha256, previewable?:bool, localPath?:string}
// options:  {attachmentOk?:bool (channel accepted the file),
//            ownStorageLink?:{url, expiresAt} (Mute's own storage only)}
export function planDelivery(artifact, options = {}, now = Date.now()) {
  const reasons = [];
  if (!artifact?.name) reasons.push("artifact name required");
  if (!Number.isInteger(artifact?.bytes) || artifact.bytes < 0)
    reasons.push("byte size required (shown to Ansy with every file)");
  if (!/^[0-9a-f]{64}$/.test(artifact?.sha256 ?? ""))
    reasons.push("sha256 required (shown to Ansy with every file)");
  if (reasons.length) return { allowed: false, reasons, plan: null };

  const caption =
    `${artifact.name} · ${artifact.bytes} bytes · sha256 ${artifact.sha256}`;

  // Primary: an attachment/preview Ansy can open in place.
  if (options.attachmentOk !== false) {
    return {
      allowed: true, reasons: [],
      plan: { mode: artifact.previewable ? "preview" : "attachment",
              caption, localPathShown: false },
    };
  }

  // Fallback only when the attachment failed: expiring link from Mute's
  // OWN storage. Third-party hosts and non-expiring links are refused.
  const link = options.ownStorageLink;
  if (!link?.url) {
    return { allowed: false, plan: null, reasons: [
      "attachment failed and no own-storage link: never fall back to a local path Ansy cannot open",
    ]};
  }
  if (link.storage !== "mute-own")
    return { allowed: false, plan: null, reasons: [
      "fallback link must come from Mute's own storage, not a third-party host",
    ]};
  if (!Number.isFinite(link.expiresAt) || link.expiresAt <= now)
    return { allowed: false, plan: null, reasons: [
      "fallback link must carry a future expiry",
    ]};
  return {
    allowed: true, reasons: [],
    plan: {
      mode: "expiring-link", url: link.url, expiresAt: link.expiresAt,
      caption,
      warning: "anyone with this link can open the file until it expires",
      localPathShown: false,
    },
  };
}

// A message that is only a local path is never a delivery.
export function isPathOnlyMessage(text) {
  if (typeof text !== "string") return false;
  const t = text.trim();
  return /^(\/|~\/|\.\/)[^\s]*$/.test(t) && !/\s/.test(t);
}
