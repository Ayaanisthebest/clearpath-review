import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/labels";
import type { EventWithActor, VersionWithAuthor } from "@/lib/queries";

export function History({ events, versions }: { events: EventWithActor[]; versions: VersionWithAuthor[] }) {
  return (
    <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
      <Card>
        <CardHeader>
          <CardTitle>Events</CardTitle>
        </CardHeader>
        <CardBody>
          <ol className="space-y-3 text-sm">
            {events.map((event) => (
              <li key={event.id}>
                <p className="text-ink">{event.summary}</p>
                <p className="text-muted">
                  {formatDateTime(event.createdAt)}, {event.actorName ?? "System"}
                </p>
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Versions</CardTitle>
        </CardHeader>
        <CardBody className="space-y-3">
          {versions.map((version) => (
            <details key={version.id} className="text-sm">
              <summary className="text-ink">
                Version {version.number}, {version.authorName}, {formatDateTime(version.createdAt)}
              </summary>
              {version.note ? <p className="mt-2 text-muted">{version.note}</p> : null}
              <p className="mt-2 whitespace-pre-wrap break-words rounded border border-line bg-subtle p-3">
                {version.contentText || "No text."}
              </p>
            </details>
          ))}
        </CardBody>
      </Card>
    </div>
  );
}
