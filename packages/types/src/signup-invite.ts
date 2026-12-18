/** Fork feature: one shared invite link; each person who signs up through it waits for approval. */
export interface SignupInviteLink {
  /** Null while the link is turned off. */
  token: string | null;
  createdAt: string | null;
}

export interface SignupInviteCheck {
  valid: boolean;
}

export interface SignupRequest {
  userId: number;
  username: string;
  name: string;
  email: string | null;
  requestedAt: string;
}

export interface SignupRequestsResponse {
  items: SignupRequest[];
  total: number;
}

export interface SignupJoinResponse {
  status: "pending";
}
