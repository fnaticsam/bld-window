const mark = (d: string) =>
  function Mark(props: { class?: string }) {
    return (
      <svg aria-hidden="true" class={props.class} viewBox="0 0 24 24">
        <path d={d} fill="currentColor" />
      </svg>
    )
  }

export const ClaudeMark = mark('M19.4 7.2A9 9 0 1 0 19.4 16.8L15.7 14.7A4.7 4.7 0 1 1 15.7 9.3Z')

export const OpenAIMark = mark('M4 3h5l3 5.4L15 3h5l-5.2 9L20 21h-5l-3-5.4L9 21H4l5.2-9Z')
