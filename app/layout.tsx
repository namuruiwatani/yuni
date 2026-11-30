import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "YUNI — On-chain wallet analytics",
  description: "Explore token activity and wallet history.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
