// 数据库有通知（执行了 20261228000000_room_live.sql）时，room-votes.test.js 里的每一件事再走一遍：页面平时隔很久才核对一次，
// 靠原来每两秒看一次才对的地方会在这里失败。手机做过什么，假的数据库照真的那样让频道响。
process.env.ROOM_LIVE = "1";
require("./room-votes.test.js");
