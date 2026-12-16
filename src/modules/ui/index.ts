// Componentes visuais comuns (#324): só apresentação, sem dado nem regra de negócio.
export { readPoll } from "./domain/read-poll";
export { PageShell } from "./components/page-shell";
export { CreateDetails } from "./components/create-details";
export { useVisiblePolling } from "./components/use-visible-polling";
export { SubmitButton } from "./components/submit-button";
export { CountBadge } from "./components/count-badge";
export { CloseDetailsButton } from "./components/close-details-button";
export { ConfirmDetails } from "./components/confirm-details";
export { TableScroll } from "./components/table-scroll";
export { buttonClass, cardClass, fieldClass, footerContainerClass, noticeClass, pageContainerClass, textLinkClass } from "./domain/styles";
export type { ButtonSize, ButtonVariant, NoticeTone, PageWidth } from "./domain/styles";
