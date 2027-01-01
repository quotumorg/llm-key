# vhs scripts/demo-hd.tape  ·  needs QUOTUM_API_KEY in the env; records a real swarm on the live api
Output "docs/demo-hd.mp4"

Set Shell "bash"
Set FontSize 30
Set Width 1920
Set Height 1080
Set Padding 44
Set Theme "Builtin Dark"
Set TypingSpeed 45ms
Env TERM "xterm-256color"
Hide
Type "alias llm-key='node bin/llm-key.mjs'; clear" Enter
Show
Type `llm-key swarm "is a hot dog a sandwich? answer in one line" --models officina-deepseek-v4-1-flash-1214-uncensored,officina-muse-glimmer-1-5-30b-uncensored,officina-qwen4-35b-a3b-uncensored --max-tokens 400`
Sleep 400ms
Enter
Wait+Screen@300s /swarm receipt/
Sleep 4s
