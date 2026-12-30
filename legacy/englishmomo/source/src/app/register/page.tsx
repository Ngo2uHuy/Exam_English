import { register } from "@/app/actions/auth";
import { AuthForm } from "@/components/AuthForm";

export default function RegisterPage() {
  return <AuthForm mode="register" action={register} />;
}
