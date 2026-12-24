export interface HumanCheckProps {
  /** A token for one report, or null once it has expired. */
  onToken: (token: string | null) => void;
  onError: () => void;
}

/** Phones send reports through the web form (`openReportForm`), so only the web has the check. */
export function HumanCheck(_: HumanCheckProps) {
  return null;
}
