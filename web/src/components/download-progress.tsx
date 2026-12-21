import { Progress } from "@/components/ui/progress";
import { fmtPercent } from "@/lib/format";

/** Takes the share from `downloadProgress`. */
export function DownloadProgress({
  progress,
  className,
}: {
  progress: number;
  className?: string;
}) {
  return (
    <Progress
      className={className}
      value={progress * 100}
      indicatorClassName="bg-signal"
      aria-label="Downloaded"
      aria-valuetext={fmtPercent(progress)}
    />
  );
}
