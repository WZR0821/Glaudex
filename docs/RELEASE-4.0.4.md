# Glaudex 4.0.4

This version cleans up how GPT chats appear in Token activity. It also contains the changes from 4.0.1 to 4.0.3, which were installed locally and never released.

### GPT chats

- Regular chats no longer turn into tokens. 4.0.3 multiplied the number of updates by a typical turn that came from a single saved sample. OpenAI reports no usage for regular chats, so Glaudex now shows how many there were and nothing else.
- Cloud usage has one name everywhere, **Chats · Work**, and one short note. The separate Chat model is gone from charts, tooltips, unpriced totals and the weekly recap, where it appeared as an unknown model.
- Opening a day no longer shows a second set of percentages from OpenAI’s UTC report next to the local ones. The weekly quota breakdown still uses that report.
- Batch changes are not activity. When several conversations get a new update time within seconds, for example after archiving, they no longer count as chats on that day. The first start removes days that 4.0.3 counted this way.
- The dotted day markers and the extra chat line above the chart are gone. The chat count is in the details of the selected day.

### Changes from 4.0.1 to 4.0.3

- Quota and local log fixes for Kimi, DeepSeek, GLM, Qwen and MiniMax.
- Cloud Work usage is split at local midnight instead of being filed under the UTC date.
- Chat counts, cloud estimates and Cowork history are kept per account.
- The weekly recap includes cloud usage.

### Verification

Unit tests, syntax checks, and the desktop, phone and settings interface tests pass. The numbers were compared with a real account on an Intel Mac. Measured local tokens did not change. Live quota responses for the five added providers, physical Apple Silicon hardware and mobile Safari were not tested.
