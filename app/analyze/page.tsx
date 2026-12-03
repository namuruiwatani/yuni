import type { Metadata } from "next";
import { headers } from "next/headers";
import { Dashboard } from "@/components/dashboard";
import { DEFAULT_CHAIN, parseChain, type ChainId } from "@/lib/chains";
import {
  DEFAULT_TOKEN_ANALYSIS_WINDOW,
  parseTokenAnalysisWindow,
  type TokenAnalysisWindow,
} from "@/lib/discovery";
import type { WalletFlag } from "@/types";

export const dynamic = "force-dynamic";

type SearchParams = {
  address?: string | string[];
  type?: string | string[];
  chain?: string | string[];
  window?: string | string[];
};

type ValidRequest = {
  address: string;
  type: "token" | "wallet";
  chain: ChainId;
  window?: TokenAnalysisWindow;
};

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const FLAGS: WalletFlag[] = ["red", "yellow", "green", "unknown"];

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function getValidRequest(params: SearchParams): ValidRequest | null {
  const address = first(params.address);
  const type = first(params.type);
  const chainValue = first(params.chain);
  const windowValue = first(params.window);
  if (!address || !ADDRESS_PATTERN.test(address)) return null;
  if (type !== "token" && type !== "wallet") return null;
  const chain =
    chainValue === undefined ? DEFAULT_CHAIN : parseChain(chainValue);
  if (!chain) return null;
  const window =
    type === "token"
      ? windowValue === undefined
        ? DEFAULT_TOKEN_ANALYSIS_WINDOW
        : parseTokenAnalysisWindow(windowValue)
      : undefined;
  if (type === "token" && !window) return null;
  return {
    address: address.toLowerCase(),
    type,
    chain,
    ...(window ? { window } : {}),
  };
}

async function getShareDescription(request: ValidRequest) {
  try {
    const requestHeaders = await headers();
    const host =
      requestHeaders.get("x-forwarded-host")?.split(",")[0]?.trim() ??
      requestHeaders.get("host");
    if (!host)
      return "Review wallet behavior and recent token buyers with YUNI.";
    const protocol =
      requestHeaders.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
      (process.env.NODE_ENV === "development" ? "http" : "https");
    const response = await fetch(`${protocol}://${host}/api/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      cache: "no-store",
    });
    if (!response.ok) {
      return "Review wallet behavior and recent token buyers with YUNI.";
    }

    const result = (await response.json()) as {
      type?: string;
      flag?: WalletFlag;
      buyers?: Array<{ flag?: WalletFlag }>;
    };
    const flags =
      result.type === "token"
        ? (result.buyers ?? []).map((buyer) => buyer.flag)
        : [result.flag];
    const counts = Object.fromEntries(
      FLAGS.map((flag) => [
        flag,
        flags.filter((value) => value === flag).length,
      ]),
    ) as Record<WalletFlag, number>;
    const countLabel = `${counts.red} red, ${counts.yellow} yellow, ${counts.green} green`;
    return result.type === "token"
      ? `${flags.length} wallets analyzed: ${countLabel}, ${counts.unknown} unrated.`
      : `Wallet flag: ${result.flag ?? "unknown"}. ${countLabel}.`;
  } catch {
    return "Review wallet behavior and recent token buyers with YUNI.";
  }
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<Metadata> {
  const request = getValidRequest(await searchParams);
  if (!request) {
    return {
      title: "YUNI: on-chain analysis",
      description: "Review wallet behavior and recent token buyers with YUNI.",
    };
  }

  const title = `YUNI: analysis of ${request.address}`;
  const description = await getShareDescription(request);
  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      siteName: "YUNI",
    },
    twitter: {
      card: "summary",
      title,
      description,
    },
  };
}

export default async function AnalyzePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const request = getValidRequest(await searchParams);
  return <Dashboard initialRequest={request ?? undefined} />;
}
