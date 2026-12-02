// Motivos de rejeição, com mensagem pré-escrita para o morador (editável pelo administrador antes de enviar).
// A mensagem aparece no percurso do reporte e vai por email, se o morador deixou contacto.
export const REJECTION_TYPES = [
  {
    id: 'duplicada',
    label: 'Repetida',
    message: 'Obrigado pelo reporte. Este problema já tinha sido reportado e está a ser acompanhado pela AMPT. Pode encontrá-lo no mapa e carregar em "Também vi isto" para mostrar que também o viu.',
  },
  {
    id: 'fora_area',
    label: 'Fora da área',
    message: 'Obrigado pelo reporte. O local indicado fica fora da área acompanhada pelo Tocha 360 (freguesia da Tocha e 2 km à volta). Sugerimos que contacte diretamente a Junta de Freguesia ou a Câmara Municipal dessa zona.',
  },
  {
    id: 'privado',
    label: 'Propriedade privada',
    message: 'Obrigado pelo reporte. O problema fica numa propriedade privada, cuja manutenção cabe ao proprietário e não às entidades públicas. Sugerimos que contacte o proprietário.',
  },
  {
    id: 'info',
    label: 'Falta informação',
    message: 'Obrigado pelo reporte. Não conseguimos identificar o problema com a informação recebida. Se puder, envie um novo reporte com o local exato, uma descrição mais detalhada ou uma fotografia.',
  },
  {
    id: 'resolvido',
    label: 'Já resolvido',
    message: 'Obrigado pelo reporte. Verificámos e o problema já se encontra resolvido.',
  },
  {
    id: 'ambito',
    label: 'Fora do âmbito',
    message: 'Obrigado pelo reporte. Este assunto não se enquadra no Tocha 360, que acompanha problemas no espaço público da freguesia da Tocha. Se tiver dúvidas, responda a este email.',
  },
  {
    id: 'inadequado',
    label: 'Conteúdo inadequado',
    message: 'O reporte não foi publicado por conter linguagem, imagens ou dados pessoais que não podemos publicar. Pode enviar um novo reporte, focado no problema.',
  },
  { id: 'outro', label: 'Outro motivo', message: '' },
];
export const rejectionType = (id) => REJECTION_TYPES.find((t) => t.id === id) || null;
