import { Card, LinkButton } from "@/components/ui";

/**
 * 404 for unknown routes and synthetic records that do not exist locally.
 */
export default function NotFound() {
  return (
    <div className="mx-auto max-w-2xl py-6">
      <Card title="Not found">
        <div className="space-y-3 text-xs text-adsk-black">
          <p>This page, or the synthetic record it points to, doesn&apos;t exist in the demo workspace.</p>
          <p className="text-adsk-gray">
            Resetting the demo hub restores the seeded story and removes records created during an earlier walkthrough.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <LinkButton href="/" variant="primary">
              Change Lab home
            </LinkButton>
            <LinkButton href="/history">Release history</LinkButton>
          </div>
        </div>
      </Card>
    </div>
  );
}
