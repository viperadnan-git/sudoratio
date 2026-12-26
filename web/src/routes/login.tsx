import { useForm, useStore } from "@tanstack/react-form";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { z } from "zod";

import { GithubIcon } from "@/components/github-icon";
import { Logo, LogoMark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useTitle } from "@/hooks/use-title";
import { ApiError, api } from "@/lib/api";
import { getApiUrl, switchApiUrl } from "@/lib/api-url";
import {
  clearToken,
  hexFromPassword,
  isAuthenticated,
  setToken,
} from "@/lib/auth";
import { REPO_URL } from "@/lib/constants";
import { loginSchema } from "@/lib/schemas";
import { cn } from "@/lib/utils";

const searchSchema = z.object({
  redirect: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/login")({
  validateSearch: searchSchema,
  beforeLoad: ({ search }) => {
    if (typeof window === "undefined") return;
    if (isAuthenticated()) {
      throw redirect({ to: (search.redirect ?? "/") as "/" });
    }
  },
  component: LoginPage,
});

/**
 * One copy of the mark per moving piece, each in a div: Chrome repaints a moving `<svg>` or
 * `<path>` on every frame, which jitters as it slows down.
 */
const MARK_PIECES = [
  "slide-in-from-right-40 [&_path:not(:nth-child(1))]:hidden",
  "slide-in-from-left-40 [&_path:not(:nth-child(2))]:hidden",
  "[&_path:not(:nth-child(3))]:hidden",
];

function LoginPage() {
  useTitle("Sign in");
  const navigate = useNavigate();
  const search = Route.useSearch();
  const apiUrl = getApiUrl();

  const form = useForm({
    defaultValues: { password: "" },
    validators: {
      onSubmit: loginSchema,
      onSubmitAsync: async ({ value }) => {
        const token = hexFromPassword(value.password);
        setToken(token);
        try {
          await api("/api/v1/config", { skipAuthReset: true });
          return null;
        } catch (err) {
          clearToken();
          const message =
            err instanceof ApiError && err.status === 401
              ? "Wrong password"
              : "Could not reach the server";
          return { fields: { password: message } };
        }
      },
    },
    onSubmit: () => {
      toast.success("Signed in");
      navigate({ to: (search.redirect ?? "/") as "/", replace: true });
    },
  });

  const isSubmitting = useStore(form.store, (s) => s.isSubmitting);

  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:grid-cols-[1.2fr_1fr] lg:grid-rows-1">
      <div className="relative flex min-h-44 items-end overflow-hidden rounded-3xl bg-tile p-5 text-tile-foreground lg:p-10">
        <div className="absolute -top-6 -right-14 aspect-[762/565] w-64 lg:-top-[4%] lg:-right-[16%] lg:w-[92%]">
          {MARK_PIECES.map((piece) => (
            <div
              key={piece}
              className={cn(
                "absolute inset-0 animate-in duration-700 ease-out will-change-[transform,opacity] fade-in",
                piece,
              )}
            >
              <LogoMark className="size-full [&_path]:fill-current" />
            </div>
          ))}
        </div>
        <p className="relative max-w-[11ch] text-2xl font-semibold tracking-tight text-balance lg:max-w-[14ch] lg:text-5xl lg:leading-[1.05]">
          Announces torrents. Transfers nothing.
        </p>
      </div>

      <div className="mx-auto flex w-full max-w-sm flex-col justify-between gap-10 px-3 py-5 lg:py-7">
        <Logo />

        <div>
          <h1 className="text-3xl font-medium tracking-tight">Sign in</h1>
          <p className="mt-1.5 mb-7 text-muted-foreground">
            Use the password this server was started with.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              form.handleSubmit();
            }}
            className="space-y-4"
          >
            <form.Field name="password">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;
                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>Password</FieldLabel>
                    <Input
                      id={field.name}
                      name={field.name}
                      type="password"
                      autoComplete="current-password"
                      autoFocus
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => field.handleChange(e.target.value)}
                      aria-invalid={isInvalid}
                      className="h-12"
                    />
                    {isInvalid && (
                      <FieldError
                        errors={field.state.meta.errors.map((e) =>
                          typeof e === "string" ? { message: e } : e,
                        )}
                      />
                    )}
                  </Field>
                );
              }}
            </form.Field>

            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>
          {apiUrl && (
            <div className="mt-5 text-sm text-muted-foreground">
              <p className="break-all">Connecting to {apiUrl}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => switchApiUrl("")}
              >
                Use the default server
              </Button>
            </div>
          )}
        </div>

        <footer className="text-sm text-muted-foreground">
          <Button
            asChild
            variant="link"
            className="h-auto rounded-sm px-0 py-2 text-muted-foreground hover:text-foreground hover:no-underline"
          >
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              <GithubIcon className="size-4" />
              View on GitHub
            </a>
          </Button>
        </footer>
      </div>
    </main>
  );
}
