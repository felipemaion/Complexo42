// Onde a pessoa está na aba Tarefas (#719): aba, missão, contador e tarefa aberta. Um lugar só monta o endereço; os
// formulários levam o mesmo lugar em campos escondidos (`Hidden`), para a ação voltar a ele.
import { counterValue, type TaskCounter } from "@/modules/team-work";
import { tasksPath } from "@/server/auth/routes";

export type TaskPlace = Readonly<{ run?: boolean; mission?: string; only?: TaskCounter; /** Quantas tarefas de "Coordeno" a pessoa já pediu (#847). */ shown?: number; task?: string; /** "Nova tarefa" aberta: "1" para escolher a missão, ou o id dela. */ create?: string }>;
/** Para onde a ação volta: a tela de uma equipe (o id dela) ou um lugar da aba Tarefas. */
export type Back = string | TaskPlace;

export const placePath = ({ run, mission, only, shown, task, create }: TaskPlace): string => tasksPath({ aba: run ? "coordeno" : undefined, missao: mission, so: only && counterValue(only), ver: shown?.toString(), tarefa: task, nova: create });
