import { Card, LinkButton } from "@/components/ui";

/**
 * 404 for unknown routes and for records that don't exist here. Demo and live
 * records never mix, so a package or deployment id from the other workspace
 * lands here too — say so instead of a bare "not found".
 */
export default function NotFound() {
  return (
    <div className="mx-auto max-w-2xl py-6">
      <Card title="Not found">
        <div className="space-y-3 text-xs text-adsk-black">
          <p>This page, or the record it points to, doesn&apos;t exist in the current workspace.</p>
          <p className="text-adsk-gray">
            The demo hub and the live hub keep separate records: a sandbox, package or deployment created in one does
            not exist in the other. Switch workspace from the header if you followed a link from the other one.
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
