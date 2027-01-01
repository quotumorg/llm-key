# vhs scripts/demo.tape  ·  needs QUOTUM_API_KEY in the env; records a real swarm on the live api
Output docs/demo.gif

Set Shell "bash"
Set FontSize 17
Set Width 1200
Set Height 675
Set Padding 28
Set Theme "Builtin Dark"
Set TypingSpeed 45ms
Env TERM "xterm-256color"
Hide
Type "alias llm-key='node bin/llm-key.mjs'; clear" Enter
Show
Type `llm-key swarm "is a hot dog a sandwich? answer in one line" --models officina-deepseek-v4-1-flash-1214-uncensored,officina-muse-glimmer-1-5-30b-uncensored,officina-qwen4-35b-a3b-uncensored --max-tokens 400`
Sleep 400ms
Enter
Wait+Screen@180s /swarm receipt/
Sleep 4s
