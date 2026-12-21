import { useNavigate } from "@tanstack/react-router";
import { LogOut, Moon, MoreHorizontal, Sun } from "lucide-react";

import { GithubIcon } from "@/components/github-icon";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { clearToken } from "@/lib/auth";
import { REPO_URL } from "@/lib/constants";

/** Theme toggle, GitHub link and sign out. */
export function SessionMenu() {
  const { theme, toggle } = useTheme();
  const navigate = useNavigate();
  const isDark = theme === "dark";

  const onLogout = () => {
    clearToken();
    navigate({ to: "/login", replace: true, ignoreBlocker: true });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="icon" aria-label="Session menu">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-52">
        <DropdownMenuItem
          onSelect={(e) => {
            e.preventDefault();
            toggle();
          }}
        >
          {isDark ? <Sun /> : <Moon />}
          {isDark ? "Light theme" : "Dark theme"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            <GithubIcon />
            View on GitHub
          </a>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onLogout}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
