const RAW_API_URL = (process.env.REACT_APP_API_URL || "http://localhost:4000").replace(/\/+$/, "");
export const API_BASE = RAW_API_URL;
export const WS_BASE = RAW_API_URL.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:");
