export type TraceEntry = {
  id: number;
  protocol: "patch" | "action" | "a2ui" | "system";
  status: "accepted" | "rejected" | "sent" | "info";
  title: string;
  raw: string;
};
