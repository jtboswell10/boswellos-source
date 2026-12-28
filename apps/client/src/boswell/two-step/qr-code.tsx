// BoswellOS two-step sign-in (AGPL-3.0).
// The setup QR, drawn here in the browser: the key never goes to another site.
// Black on white with a white border, also in dark mode, so phones can read it.
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useTranslation } from "react-i18next";

export function QrCode({ value, size = 200 }: { value: string; size?: number }) {
  const { t } = useTranslation();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => live && setSrc(url))
      .catch(() => live && setSrc(null));
    return () => {
      live = false;
    };
  }, [value, size]);

  if (!src) return <div style={{ width: size, height: size, background: "#ffffff" }} aria-hidden />;
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt={t("QR code for your authenticator app")}
      style={{ display: "block", maxWidth: "100%", height: "auto", background: "#ffffff", borderRadius: 4 }}
    />
  );
}
