/**
 * Camada natalina transparente do banner do perfil.
 * O PNG é a arte aprovada no segundo comentário da PR; a imagem de capa do usuário
 * continua intacta abaixo dela.
 */
const CHRISTMAS_BANNER_OVERLAY = 'https://github.com/user-attachments/assets/5effa7fa-2b76-4701-90e6-7920c461b458'

export function GrinchProfileBannerOrnaments() {
  return (
    <img
      className="grinch-profile-banner-ornaments"
      src={CHRISTMAS_BANNER_OVERLAY}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}
