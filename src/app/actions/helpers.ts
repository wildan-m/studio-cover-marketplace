import { redirect } from "next/navigation";
import { ZodError } from "zod";

export function withMessage(path: string, kind: "notice" | "error", message: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}`;
}

/**
 * Runs a mutation and sends the user back with a message. redirect() is called
 * outside the try block because it works by throwing.
 */
export async function attempt(path: string, work: () => Promise<string | { redirectTo: string }>): Promise<never> {
  let target: string;
  try {
    const result = await work();
    target = typeof result === "string" ? withMessage(path, "notice", result) : result.redirectTo;
  } catch (error) {
    const message =
      error instanceof ZodError
        ? `Please check: ${[...new Set(error.issues.map((issue) => issue.path.join(".")))].join(", ")}`
        : error instanceof Error
          ? error.message
          : "Something went wrong";
    console.error(error);
    target = withMessage(path, "error", message);
  }
  redirect(target);
}

export const field = (formData: FormData, name: string) => String(formData.get(name) ?? "");
