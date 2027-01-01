import * as React from "react";
import { z } from "zod/v4";

import { useForm } from "@mantine/form";
import {
  Container,
  Title,
  TextInput,
  Button,
  PasswordInput,
  Box,
  Stack,
  Text,
} from "@mantine/core";
import { zod4Resolver } from "mantine-form-zod-resolver";
import { useParams, useSearchParams } from "react-router-dom";
import useAuth from "@/features/auth/hooks/use-auth";
import classes from "@/features/auth/components/auth.module.css";
import { useGetInvitationQuery } from "@/features/workspace/queries/workspace-query.ts";
import { useRedirectIfAuthenticated } from "@/features/auth/hooks/use-redirect-if-authenticated.ts";
import { useTranslation } from "react-i18next";
import SsoLogin from "@/ee/components/sso-login.tsx";
import { AuthLayout } from "./auth-layout.tsx";

type FormValues = {
  name: string;
  password: string;
};

export function InviteSignUpForm() {
  const { t } = useTranslation();
  const params = useParams();
  const [searchParams] = useSearchParams();

  const { data: invitation, isError } = useGetInvitationQuery(
    params?.invitationId,
  );
  const { invitationSignup, isLoading } = useAuth();
  useRedirectIfAuthenticated();

  const form = useForm<FormValues>({
    validate: zod4Resolver(
      z.object({
        name: z.string().trim().min(1, t("Enter your name.")),
        password: z.string().min(8, t("Use at least 8 characters.")),
      }),
    ),
    initialValues: {
      name: "",
      password: "",
    },
  });

  async function onSubmit(data: FormValues) {
    const invitationToken = searchParams.get("token");

    await invitationSignup({
      invitationId: invitation.id,
      name: data.name,
      password: data.password,
      token: invitationToken,
    });
  }

  if (isError) {
    return (
      <AuthLayout>
        <Container size={420} className={classes.container}>
          <Box p="xl" className={classes.containerBox} role="alert">
            <Text ta="center">
              {t("This invitation link is invalid or has expired.")}{" "}
              {t("Ask the person who invited you for a new one.")}
            </Text>
          </Box>
        </Container>
      </AuthLayout>
    );
  }

  if (!invitation) {
    return <div></div>;
  }

  const workspace = invitation.workspaceName || "BoswellOS";

  return (
    <AuthLayout>
    <Container size={420} className={classes.container}>
      <Box p="xl" className={classes.containerBox}>
        <Title
          order={2}
          ta="center"
          fw={500}
          mb="xs"
          style={{ overflowWrap: "anywhere" }}
        >
          {invitation.invitedByName
            ? t("{{name}} invited you to {{workspace}}", {
                name: invitation.invitedByName,
                workspace,
              })
            : t("You're invited to {{workspace}}", { workspace })}
        </Title>
        <Text ta="center" mb="lg">
          {t(
            "BoswellOS is a private place to keep notes, plans and pages, and to share them with people you choose.",
          )}
        </Text>

        <SsoLogin />

        {!invitation.enforceSso && (
          <Stack align="stretch" justify="center" gap="xl">
            <form onSubmit={form.onSubmit(onSubmit)}>
              <TextInput
                id="name"
                type="text"
                label={t("Name")}
                placeholder={t("enter your full name")}
                autoComplete="name"
                variant="filled"
                size="md"
                {...form.getInputProps("name")}
              />

              <TextInput
                id="email"
                type="email"
                label={t("Email")}
                value={invitation.email}
                disabled
                variant="filled"
                size="md"
                mt="md"
              />

              <PasswordInput
                label={t("Password")}
                description={t("At least 8 characters")}
                autoComplete="new-password"
                variant="filled"
                size="md"
                mt="md"
                visibilityToggleButtonProps={{
                  "aria-label": t("Toggle password visibility"),
                  "aria-hidden": false,
                  tabIndex: 0,
                }}
                {...form.getInputProps("password")}
              />
              <Button type="submit" fullWidth mt="xl" size="md" loading={isLoading}>
                {t("Join")}
              </Button>
            </form>
          </Stack>
        )}
      </Box>
    </Container>
    </AuthLayout>
  );
}
