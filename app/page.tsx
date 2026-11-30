import { Input } from "@/components/ui/input";

export default function HomePage() {
  return (
    <main className="min-h-screen bg-background px-6 py-20 text-foreground">
      <section className="mx-auto flex w-full max-w-3xl flex-col items-center gap-8 text-center">
        <div className="space-y-3">
          <p className="text-sm font-medium uppercase tracking-[0.3em] text-primary">
            On-chain analytics
          </p>
          <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
            YUNI
          </h1>
          <p className="max-w-xl text-muted-foreground">
            Explore token activity and wallet history.
          </p>
        </div>

        <div className="w-full max-w-xl space-y-2 text-left">
          <label htmlFor="address" className="text-sm font-medium">
            Token or wallet address
          </label>
          <Input
            id="address"
            placeholder="0x..."
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </section>
    </main>
  );
}
