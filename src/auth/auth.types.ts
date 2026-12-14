/** The signed-in user, as handlers and services see it. Never carries the GitHub token. */
export interface AppUser {
  id: number;
  githubId: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AppUser;
  }
}
