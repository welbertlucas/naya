// Na suíte, a lista de módulos desligados na plataforma inteira (src/lib/modules.ts, PLATFORM_OFF) fica VAZIA: cada fluxo (agenda,
// confirmação, lembrete, agendamento online...) é testado como se nada estivesse desligado globalmente, e o próprio interruptor
// tem o seu teste (tests/unit/plataforma-modulos-desligados.test.ts), que o liga de novo com vi.mock no arquivo.
import { vi } from "vitest";

vi.mock("@/lib/modules", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/modules")>()), PLATFORM_OFF: [] }));
