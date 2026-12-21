import { useForm, useStore } from "@tanstack/react-form";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { z } from "zod";

import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useTitle } from "@/hooks/use-title";
import { ApiError, api } from "@/lib/api";
import {
  clearToken,
  hexFromPassword,
  isAuthenticated,
  setToken,
} from "@/lib/auth";
import { loginSchema } from "@/lib/schemas";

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

function LoginPage() {
  useTitle("Sign in");
  const navigate = useNavigate();
  const search = Route.useSearch();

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
    <main className="grid min-h-dvh place-items-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <Card className="w-full max-w-sm gap-8 py-7">
        <CardContent className="px-7">
          <Logo />
          <h1 className="mt-10 text-2xl leading-tight font-medium tracking-tight">
            Sign in
          </h1>
          <p className="mt-1 text-muted-foreground">
            Use the password this server was started with.
          </p>
        </CardContent>

        <CardContent className="px-7">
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
        </CardContent>
      </Card>
    </main>
  );
}
