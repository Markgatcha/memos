import GithubIcon from "./GithubIcon";

type StarButtonProps = {
  repo?: string;
  label?: string;
  className?: string;
};

export default function StarButton({
  repo = "Markgatcha/memos",
  label = "Star",
  className = "",
}: StarButtonProps) {
  return (
    <a
      href={`https://github.com/${repo}`}
      target="_blank"
      rel="noopener noreferrer"
      className={`btn btn-secondary ${className}`}
    >
      <GithubIcon size={15} />
      <span>{label}</span>
    </a>
  );
}
