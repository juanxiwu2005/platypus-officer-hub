export function PlaybookReviewDot({ count, testId }: { count: number; testId: string }) {
  return count > 0 ? <span className="playbook-review-dot" data-testid={testId} aria-hidden="true">
    <span id={testId} className="sr-only">{count} {count === 1 ? "report needs" : "reports need"} review</span>
  </span> : null
}
