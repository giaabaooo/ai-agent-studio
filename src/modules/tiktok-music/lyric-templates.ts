import { randomInt } from "node:crypto";

const templates = {
  city: {
    vi: `[Verse]
Đèn ngoài phố tắt dần sau ô cửa
Còn một vệt vàng nằm ngang tay
Có những điều ban ngày chưa nói
Đến lúc một mình mới nghe thấy

[Chorus]
{topic}, cứ ngân lên
Cho hàng đèn kia còn sáng thêm
Gió đi qua mái nhà im ắng
Mang theo lời mình để quên`,
    en: `[Verse]
One yellow window at the end of the street
A half-written sentence tucked under my sleeve
The buses have gone and the shops are asleep
I hum it aloud to see what I mean

[Chorus]
{topic}, stay in the sound
Till the last little light in the city goes down
Let the wind take the words I was trying to keep
Let them land somewhere warm tonight`,
  },
  motion: {
    vi: `[Verse]
Tiếng chân chạm đất, đèn bật lên
Một nhịp chạy dọc qua hai bàn tay
Đếm từ một, hai, rồi quên luôn ba
Cả căn phòng nghiêng theo nhịp này

[Chorus]
{topic}, nghe rõ chưa?
Bass vừa rơi, mình xoay lần nữa
Cho câu này chạy một vòng thôi
Rồi từ đầu, từ đầu, đừng dừng`,
    en: `[Verse]
Shoes hit the floor and the lights come on
I catch the beat before the count is done
One, two, let the third slip past
The whole room turns when the drums come back

[Chorus]
{topic}, say it twice
Let it ring when the bassline strikes
One more turn, let the whole thing roll
Then run it again from the first note`,
  },
  morning: {
    vi: `[Verse]
Nắng rơi nghiêng trên bàn gỗ cũ
Ly cà phê còn để cạnh đàn
Một con chim ghé ngang mái ngói
Mình vặn nhạc vừa đủ để nghe

[Chorus]
{topic}, nhẹ như hơi thở
Chậm một nhịp cho ngày rộng hơn
Cất tiếng hát vào trong túi áo
Mang theo qua hết con đường`,
    en: `[Verse]
Sun on the table, dust in the air
A cup going cold and a song on a chair
A bird on the roof keeps time with its feet
I turn the music down enough to hear

[Chorus]
{topic}, soft as a breath
Give the morning a minute before the rest
Fold this little tune into my sleeve
And carry it down the street with me`,
  },
  forward: {
    vi: `[Verse]
Viết một dòng, gạch hai, ghi lại
Giày dính mưa vẫn bước qua cầu
Việc còn dang dở đợi trên bàn
Mình về muộn, nhưng về để làm

[Chorus]
{topic}, giữ câu này
Gõ lên cửa cho ngày mai nghe
Đèn chưa sáng thì mình bật đèn
Thêm một bước, thêm một nhịp`,
    en: `[Verse]
Write one line, cross two out
Wear those wet shoes across town
The work I left is still on the desk
I came back late to give it my best

[Chorus]
{topic}, hold that thought
Knock on tomorrow with what you've got
If the light is out, I'll switch it on
One more step till the beat comes round`,
  },
  paper: {
    vi: `[Verse]
Tờ giấy gấp tư nằm trong ngăn kéo
Mực xanh nhòe một góc tên đường
Mình trải nó ra dưới bàn tay
Nghe nét bút cũ chạy qua trang

[Chorus]
{topic}, viết thêm một dòng
Đừng gấp lại khi trang còn trống
Ngày mai nếu có đi qua đây
Mình để lời này đợi ở hàng cây`,
    en: `[Verse]
A folded note in the kitchen drawer
Blue ink blurred where it touched the floor
I smooth it flat with the heel of my hand
That crooked line is still where it began

[Chorus]
{topic}, leave one line
On the empty half that's left to write
If I pass by here again one day
Let the trees keep what I meant to say`,
  },
};

type TemplateId = keyof typeof templates;

const defaultPool: TemplateId[] = ["city", "morning", "paper"];
const byPreset: Record<string, readonly TemplateId[]> = {
  vpop_ballad: defaultPool,
  lofi_chill: ["morning", "city", "paper"],
  acoustic_indie: ["morning", "paper", "forward"],
  vinahouse_remix: ["motion", "forward", "city"],
  rap_melodic: ["forward", "motion", "paper"],
  phonk_gym: ["motion", "forward", "city"],
};

export function pickLyricTemplate(topic: string, presetId: string, language: "vi" | "en", previousId: unknown) {
  const pool = Object.hasOwn(byPreset, presetId) ? byPreset[presetId] : defaultPool;
  const choices = pool.filter((id) => id !== previousId);
  const templateId = choices[randomInt(choices.length)];

  return {
    templateId,
    lyrics: templates[templateId][language].replaceAll("{topic}", () => topic),
  };
}
