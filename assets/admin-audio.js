// ================= 商家端提示音、语音播报、屏幕常亮与保活 =================
const ORDER_ALERT_AUDIO_URL = "data:audio/mpeg;base64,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VVVVVVVVVVVV//NixG8AAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zYMRwAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zYsRvAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/82LEbwAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NgxHAAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NixG8AAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zYsRvAAADSAAAAABVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/UMubL/HV5zF4/fxxNxHuHLh+AYwD1wMqcA0gXhZQUSuBkgpOjU8vpGhoPIfkK1Fy/UaEQJs+NwQjEBwt4AaD/yTIAVCCGknBEg1WJKRMkSRIv/0GIoeNzydAqjrJwUiVhcJKF1H/+00Wmhmi02n/82LEbwAAA0gBQAAATNY4SuXSLmiyqOYTZh//80W6Cadb1vXLSyqomTE4tEwPIpGoz/5P/khGMQKqvIJVEIJJNsnIGLGp2YxS8KGCe5+QyEHedRrJ5VlAEIAXoRrlGpkkW4yFWdReXkR/iGrE7BbHbGnXBt+qJ6MXOY5WJzVyjo/WIrDZRsLfhXv3yggxb4ealxNK81IwzPosFiWp//NgxP8nkxIkAY+gAFufyw21lhVxmzE4w2GDJGltaJ9ss8uG9mhVnZLMLtgi2bJm17EYI+LtcZUvaMDdO4MzbCer3Y5vHlzD1PRqb3CTUWJFk1qHqmOyQo2omnlJH0skOJF1KxMLxuV7dHUT6JLduneQtXfRIz73YbUpEfyK5zjRG9/e8Ny20LdW/DF32cRJM1mrO11KJeSdJshr//NixO86HA4oD494Ac8yMORQjzL+rTwUzGlzUY1AjEMljjr7jHhuUrbGVEBgj2hbXOnTMIeY7GZDHEs1QWKBF3DZ5Cds7hO9w7fPn1YkZ9LBb51Y9WGMuZcLwsxbRXu58Qt5khRIcZSKxpi0LA4vi3tdrxLv6x7z1vekP6hXgNz52xy5RzgoC+HQCALe7jlzJehDBiHeLI+hQoEkXP/zYsSWNkwGHAGPeAHuuaRokZwpI934lcS2h3VAgBvnGxl8SgsD3sbkwSRJq43fVfqFqu9/ObXzr0tvG/j63r6+9/6387+IP3nWafVMwcq4VQEBJIHJHJJHGo1AIgAvRvOLnYgGL/jYySz7otyBTSS7yhDPERrDwuj/pBNI+RO8mN/HfTut1NVoo9PqOq6v6u17Mo+oPaXZ0dyxSDz/82LETB/q/rZfgkACqjR/6fp3R8aHj5LF7h2DsH6MFDDyDF/ivxeRSR1yYRUzf5wWR3hSywIID////WHznKBguh/9vrrba0mN/afayI8REQDFYtzI0mb/0l0uPWqj6qK7hE636+rsgUCAwPxSpcgmOpck4UkfZZQKBEBQJkHzPxXPVXv2kYdlXN2sVf36PEXWmZRQcAgL0os4hYvo//NgxFwd6rruX8NAAjbFOJ4u/HWIxx48ioBlGL///+xAYY88LiYV3V1YZ3e2yxpAg+z9Cebl5yOguXiKfDkJLZxE6BjpOipMssl3Ux74S7O74dSYFomC/Nm1ndqZonydTOdDfdnS6Z2VvGPOKqEzjP/fVDsYzl2dNjOhlMkaORA8EhYeiAaLIowodbT5d0Mr3/crf/8WlRf/0vL2//NixHMfm7rS/mGKvnSZ7tM4wDCvw6HCygsAQBGBk5FdZUamh+QBRkyljRTLyAoCW++iYi9IvGKLDdavyGKlbHGN0+OOV+33V2vl+W6fCretA1mJGhTwobi8mc3GVFrcBzuysC0ynaGWcSOPU/EMfyKE/1vFXpzKQ+VUdKfJGoBDhYnJvcdN07NVTQ1hRwUYjBzmSPSDZFmR7hFcYv/zYsSENrPyeebLxV0zNy6RCqYpYkJXK6Kxm6PSjVgbwkxAx4v3BvISex/ni1EqOl+hLg9jPrxFK4ubwtxhlKmWWG4Q4N8/OqzYZtzW/////5ZrTVr//631mZSqjlLoZWZYVspuI1uNUCVoZJPe75e4KThigKYAJmDERABGBpxMi3MJtW8oFXguwGmFf/OJsX3m6JGdiqrKuzKj0lT/82LEOSmDvqZO28T++0f+W2vfdf/e398f/6x8v5I22BaJaZbsIYPkkzLHlJW2OWGxhUWKMF6WzuBimHma4ewmVhxR46iUpqDEOBueELIcxLN36GEqe9DGcisyPZOisYMFFmIz3O6Fa3/85znOv//vnt+shSIIdGjkDNiv+gAN7EVu2aFi0guxB2UJ7ZvdNDNp33XbZzO1YbcuYy5s//NgxCMfK6a5lsGE/yxpoOHQJGEEkZdpZoZ4iL9XiyCH17uSkMLSDFUGJhoZL6mgcYdZpVz8/v4//z295NSEsBw9FfBnuaMzs5zf+jXe2mnon9sdt2Zdklf/9P///10R9wSjFu1fjdC7qkW/kzqLKhXrj+k73uu6VYJOnoqgLSgy5Dccnuww9cO2wHmYYXOGGm2ec0HilYZNUeil//NixDUfC665jsGK97FqrcKS2rYltU8t/W7WwLgMZTO/+/8pqP0VZlKcSOKo7TM6t/0NXnR2uzfvJQQVysdmf1b/+9jyKcjt57JPbSh6aRt+erysKuABgBgCcdJfZgTEi9LHSL0XtrABhnulq20aX5uqdyGzYgFp7Ug7PdYPetCWe8Tx+vCTh9mA/PaWw+XZ9rSmrJaxa8ovKCx9nv/zYsRIH4LiiYbDENErA4WcGo40f0l/fVTXzF8cd2ssw6G2NIDoMocPJkurdSG56pZWPb5/1//5r8HqS5FRWuUlB0NkgBLhqXetkUIu1hgBSqAeIfKFb2QDSxqcdtccwneekmn9rSn8BKfbYU89S6oyfokRXgJj+Sh/yn6er+VflN2Ts5JdsUiWLUs1MRP8fz3c9WVEtPbWLTBt1Az/82DEWh56Qnw2w9CwENGHwWWkqW1LiursSETrBKRBtMO/jjgfMFBr2E03Py8gigDk59pAMMFtJbCgbAJZR3qOxEVT7TJHjaSgelTj/jz3Y/NONe+q4PdVoJy1TPVX5MrAwN9VpLsW8IlK8cq1O3dD/q3zWNLdkgPCzSZWWAE0CT5kXT9tz//2O0pGiyZ0BVbqFjNQYoMKozA8U0P/82LEbx+qvmwsyYdpJpysa9P/nNzUrVEvLG+0siCQEBZ505cYIJ+BiTcaQnA5K1LIaUGduniLoxipzUsz3SyiWC5IQEBwot0E4FBAWH4LzkJKMtQ9QseHUh2ew9JinuL5mXrnjp9R1xY8a8XpMvduYkT/793L9xU3doiU7xsiDpqJ48XFzDEIBisH3g/UQXjEMHMRttu211kutt0j//NixIAduk5oNVlAANU0IgKyCvqn6yuI9AjbauTYTBVkKbEPMohyym0qeTYVCeuypxjOjMRyYT/fm0lyTkscmpClqIdKHHbERyxWNDR7PVyAmC/SKIheIcSF38BqZVtg02TzovDj2GC5SSNjHBpZPLCLVkajkyKAgkrVEs/gR9vsbc4VtW1lvzLHq8Rzhd1R+qVecZiZrd5LncSPBf/zYsSZOVP+vl+PeANc6TjipH8eRkpDdP/T/X5lsLl1MPxUH+vTND/ed9QPmqbK1hnxrOsf///////////s8kSA8oya7ytI0GOzw36x/JGltmua69bUjVERVbr/9pbW4iEJd8H3HJo0o1gich5gfEFKPqXuYYtHaW2W5uLlaDnBegxYM/7jiIpKaJqbj91VCgdRBSghBeHiDVEm/Nf/82DEQx4qutZfyEACxctOzFwiBwNpG5u+f7ppJKiRLBmtBOY4grcF9cX8fEspAIBE9mlLKiyjYl///+Ir7LEiQBCqeId21skaQAQpv1IKPppGcFGgfHi1G+BGJTlB4x5caPoCGQr4aI7DyajNPNv3FMOBsYICCDTN34au19M6qE0gEZl5TdAatYCRXz6RZbKUCuDwO5qv/ppEjev/82LEWR5L8s7+0MreTX/tM5UFkQWKh6OXb/6A2tK/RH////////zI+/3zILPVZKSClUMAA4CtsJBYZA7gCEQnLS2bbBxlk4mMhXB5j82CRAAwTUjACDTTLEkzaKziBctR1XF8/bMyOEXSdW5XLeYUTVKQbw94vEntTUfO7UYX8O1C6oXKloomwKxQEIVBRqB7uHDUSgdbZz+UaXOu//NixG8zer6K7uPS/eXQ02RiVDg4s/iRFao0s4OJdjAKlCDcVyoN5WlkwmFMJQ8FC3J3Fq17EurywqViyrpN8ryqNbdV/X6sWpVJhdTyAzMK/////R8Bw/p8D9ZvEeZ3xExCsMMwdH9XAwP0ZislscAFO4p3UpdQWCmGcAYFndVmItA4KU9RxBqSVjb5XZSs1l8jnIg6L5zlDK6eI//zYsQxKiwWulbBTV4/jhSxmVWNYbq3s81ZCVQyr09FcgoCB0DoIIKihx5Vd2RmEj2nK5aqaqqqnMNEjEI9XBRwmJFEhUSIHDEnVl765Vvrs1P/SiHUR7uadVu//dUFFQpSBRs1VeUYLNfUtc2cmYqvJGtGowSS2SWyRRYkk5IlppHDiW1ABTaNhPcrXv0ucQEbBwlvtFbNlYIwUUn/82DEGCSCCqJGy9jUOjqS24DRi+EOT6ufBxC4HReHBTqrnt6uThWurP2T23nF/TXzJ738FuiMCcwcw8C3qtUKwAglueNWOTQlpzs6HZOdLsfo/Ff4P2nZDuNxRVxT5jWNEw+0dNQHKq93To/WRnnG+W0dEJ7I0q8cBnCX+b0AsDQNA0FP6xdIFW2uSySZh1RJoroxgvpMa8i0PVH/82LEFR8j7sJWeYUWO1LTIQcUiyqYsEqLe4qt3OuTRpvjHJAn1hQGCR3uy136jp49fQVM5KUZev6rfv5oKYbdXD/ftNSaas12U9GpI13OeWq90berkVz5GdTzuQjf6Mp/////dP//b//q7kaeRrorwgg7+QWCJRtzLmyo+US1fv1agoKZ1ZFRWOtCpZ7s6VvS6bdABl//znOVF1n+//NixCgpO/bVrhGfqzRmfwIwgQQMQidxydx2LfX+wZdkCzu2RsfucNDy3oo41W8jMrxduaq0ozLUidaY7/USMws+1WKAcaKgX3DiWevsquNrMbNN6rbNN6tXDYzumZWtze8c2Zhbobx3FfQZYk8V9BgXmi2lpHrPWT2gx8yX1u2dfbYu3m4+UTQSFkrjjeAVd+GL3lpOoUiPXLPO6//zYsQTHQv21k4aC+dQmn2/brDdr/yVl0oswQ4Xan//lb745iUU7L+RVlMi0fjqScvF6RqVTm96q44lbIGBsVH3YrRjiqiYkUE5izxdJSyHwMRC0qrY6////////1Mo1AkribM5Isxw8RhVCE+u1dW5LLZShJuE4CHplGUb4VC31k59q9O/KuCzaU4PY1ztYaj/WRq/dTMcrOQxCsr/82DELh7T8uJWSI1fVF/pahy0W6/ppejqj+hu+jnUrHOWilR3RSlCoDAop2I6sVA02Z5ZfBlb////3G5ublVNOzs7Nebm5uTTs7PBZ6OxubO07PhoxOFVQYGVutj/+AAFFmNbaCYeKYGrRoAukwtMDjgxySDn55MSAEwcDXYMVhuCVLQfAbW1ZEpay6QHrdUSGrS6af7Rzm3O297/82LEQSAZ9rYu4xSal+bZAjsylGRs0SgP6i3zi+qVUkYhHqCoRuqLQxkS1TWRTWXVjfmUmygecW4ieBXArqco98Nf////xcFUbYlySpIpf+gANyjU/RQacGtnpn1BjiedvknLaOfQymKvdv/CV2hhTmoTrJeGt/2j1iPh5WRTegmn1T5+vVGZhL5bf///u6Ik60///////////+OY//NixFAerBbKLsIE1mCmBKHIcQw6McxEIeIVyFIpyToJFgIsIQDiDig4YIHcAUWEFBAYsIMLDDWIEz/wGLloT6MQ5Ng1VPhdZUWym57B0rf9bo+VvWIlIlHtKcgQ0m2OlHEJ2Sgat818HVwDwh2odALTEQ9f3/E1KjnJD2XNh16a67QzO5Hb6KymlDClqpnX/t0cjqiCIIPU1NtQIP/zYsRlICJetjbCBN7UWihf1UxI8BLJPBaQeElmVC0ypEJLQoWmFNmVoLe1ugVHNQNKhUyi5kDLD2aa+JFnx3uYyGsZ6/1FN3cUU4dd7Cev8DNSKP+Rf2Fub2G/CJzQrClCACvCz4SU0LzTfKgYtzhP+6EYIAIEOEYEJk8kDEE3k6woMEbdedz8MmTjAkmjUQZqiAACwwMBh5QEP///82DEdB5azqpGSNMc8oNfDHIKbkjs1ISuvTK4y3RdRsuFdQjWUc9EdlskLER2fB86clRO/KtlTfIfmfnfvldssZPIT9dEtfODwqLKRMVo/r/fF9t2BamrrE+stsVt/G4E6qn9elaNNQWQyoS1B+cITy1ibXUlpU6fmiuK7tbNpEagqkIJwxD0krDofjUfhJLwcE4IgCoVk5ZehdX/82LEiStz6qpGYxs8sTeDCCkOwuGajE8mgfRUYnEXZ//rb/////UtF0al6mstAxQtqpG0ZI0cF7AQ8msoGpy3A8q9djm4DwmkipkUTPcuABBnt5iAXAAgkWL224z9esHgeWmy8ek8EyiV8gosdgha56mNLo5FxQY9aCojigqVYcU1jEkwmJmruZwPNY4q1t7DAW/kiQwPbSwC/hYM//NixGsdcQK6TjYYqhelH/sh08KbRZhGdaREcpXCxs+RDwT5FwyeBqFXexIUP8cIX6VFlFzwloh3DgBihOcAcIitUEhMStmh+oXLCoJMANoIaL1zntGbbIbHcmM+Hl6KxwiaKsaX8zyWxWs/5nt8mTL+u3+bZM7ANRBYyiTnZ//nwjG+r/UeBVR4j/+NUGQK0SqLNrJGjNenNybUqv/zYMSFHvKmtg57Bn5S/o8ilwrlt4tafEM9oxISCH8KR7q5vlNVyEIAe1BxXxfLNCfmOs2Uh0NObYVPtVy+MT69AAdTgbnU+Qi5FU5wU4GxZCZCUVGQjs5CgY7+r0+3///RluVjuq3b29JA4tS2BAWZ/t//9ZJICAANR6RltYiQCF+KOlGorf12a1ee6Wvc9EbrJAEDqsMiqxOPPP/zYsSYHlqqzhbDxH5VBO0gIGfVMcmJh3amCnscmcJ5S6OA0kuMvWWN3fqHs5izLe0l3Eg+26MaHbn5kXWUI/XgjuDH/coRuO4r7uwL/e/7cz+n//6O7///6xu/vP/W////+lgNIjRwJ5Bx5EsBo0iNJEjwJwAQHESxBlIjSK22AwHo5TTNkIjKK4o2UBSaWqKphSXrxNzk9tToue3/82LEriO5ZrHmfkbRDiQ4mSFKtgteAHGWI64oCGQuPisEXpZfQsOBQS1HgQxASDsOZKQwK20Qug1Y0xtmdy2dyludl/T6toCYApCGuT2mi3QODJUEQbaEFTxCNc8iKBRilNQkf/kg4WiIqFiKKtXUYX/Jdz+B1GiovCt2/7NpcM5i8VZThvKPQfnMXlLnISSB3vZJLm409Obl+YQS//NixK8f0aKp5MpHRIVirUdiBXVTwwZ7cfKXyPIrmRfaJIEBC2KzLpbkWdJjUjVucxTmt3PvPcump29ZhNGFM3z/nz+cHFzpAD3ulFW40+GP/8VGkyC73ZODFuNy0b3wEpHtUwxMzyMxr1mbwKiqenMVoRPF0LNeUK9FmoSGAAQNYbJXba/oo6V1WmuVqV2bqmqGG0K0cKjylFaOOv/zYMS/HnqqzhbDBs5qVqL5XX/+GWGv+IX1WuVa1XXqlNhmv4ni5Xhoa5qGdbyaY6TVigRUUMCkpIbCxYONxRshhgQIAwNBALzME4wlSyvYAmItrpVvw+gLAQwAV0E1OoONmLJkAOEDohG2QSZXQUBQERg4EcgiAzEA5nM8pkgkBxWukwEBMCBjAAYw4RMADzITEsonwweXw+CEw//zYsTUHbLSqX9MQANeGkhAKCuUKuR9hQHD5aZTecnKWvP2HcdeLO52GKeIumydyKeHoY7nS1u526e/TyivF+ZVn8hyi5Gn8iLpR6D3hbBUwpK+NPfrQJyo/FiLUTay6MRB/ILi7uLDtpi2FwK8OoTAIGJCstZGXIHgqHV2/3n////97//8seB/Z+ISiKP5Ywzz//9icub2pSRV55T/82LE7T3rDmz9j9gA2akupM/////A70K2zO6C5Gpf2kZKFidAgIVovYZOlrXy7pyejpQiQmht3G6KfOlTSIhKnM9QV2HUjliatpnfhJ6eYjunYyKMFyMXSEXaIjioos/q+5j+Y75X4//rYxUNNDRIorjRUYICi44hZSZ+IzxYsko2y7v6Lcsbf0jvf/57j/AAP////6wwAdWPIMdD//NixIUiuyLSP8lAA8MAPdmoAWUoTAKQIOzY+VIOBlvAmT5TEpFy58UFtd7TY9my46KxQCtf59FcQCe68w0ZGI/A2BtkRDZecQyyvr0hUKcx9XSlPZTNkEABB2AgijKbr0Z2IDVyrTK7XRXRaS+17KbMzlsczKRyr/TigGWQeFDylA1+IgaDv/xcFTCxcFTFud9qryrkQqmnuT3duP/zYMSKH+qmre57BJpzl0cMZGuentWiCmBMpsL6QGFRoHRbtKpWiu1SetugztQN4r+68vhi3fpNyjGtlnUrWcjEJ0IqFcx0dioyors255FVxfRGZUbX0uk1F/1fRaf/5df6fRn/7WP9P//6yB5ykyBaSZA85RMgWkmQPOUmYXS0DypXAsCJDCYIJJBgsQSUmQPODBYIBEQ4QDgSI//zYsSZJowW0jbAjV7DVYoioDMnBgPXcKH4fqsil3WEus4owExZS3qBxMsR1D1WZwvDGCDDbUh9K4yUNb4TY3sM1HzKzGUhqQO081XiDArG+IkVQ7Tuh+672VldHCHOLT/tSRm6zqlGc7ToRkb//+RkZnWhfSnQkiCUBHj6v///+wALexRxI4MKcfIK4ACi9jijaUlZN3e29JXuZ4r/82LEjh8astIWeMVm1Q25cn09KMvgtZdUHFaaPZE0MKeyzBXJbNmhoqBWkMK3YGVa///2lKczr/tZNdKdNKgjPKrFQzl2p0/2///kJX60///MoUSgEKUBMoCJQCMUBcoCiGgrYqE2LDTYSU4FyGgyUUFJarW0wZP+W7hlQHCuhFwxW1Xk1QzBZSTvlCmCIOaXUk3sWOWRZ0v1Xck3//NixKEd027NTnpFC2Fhlr31JoxYWVS2Zd6PlzZRUokGuqTGUq7Ll1ZHrUyWILsMdFcpWTTvUpRBqDAiJFF6sY7WTozXFg60nY4UPfzkTxPKShy2H5SBCAnD5QH2BBYOOB8+QnamAIBibk3nwfyiop2DApMeE+fP3HDCrZLtSHqnLxmuqkpdFHNqZE8REiqD8JQ8amOpj1Kt9/a2cP/zYMS5H/Ku1jZiCrrXqzP/oCBeZqVXVS/Pba2keqobUMl+X/83Ip0Kam74rJfsvm/83/j/YvjPO/p0UVCGZBXQXwVwUdCG4guIKwFNBRwKKiguQVWeZSqVrrXXdpZnUppeU1NEfl0PTTxOEnaqBTIOSpdGZU5UijdJlWoI727GKt6iZzTw7LYwrpXyIa50oUfaXVixPhIBKJJMl//zYsTIIBnynj56Bu1vVftv7a7byvd4YkASZoSeRIL/+tL/h/eMg8Boo7G2/Ln7rUzGts4cKNfr9aRW6hN+9F2lA8BwEAMhWSc8B9R6k4nI6GTjPQ+V2LCpkKSAsURvYmFxWsxdp5zTzk1rJ/J5hVhsg5RBACodJBWFlsxMzGQasZqh2ZLnxg2gUeYMlKkDAS5GNqj0+5d5kKgUkHn/82LE1x6h8lgAwYdpHOHHkHz1tawGJI2+5DQcKJsWs6tC9Z7bbdJPu39EY0U2+pVMQU1FAtlgQh2bdOhKe0cQIj6VlRycgRKZ4WiSsfPWrrrmLBkuXLo2nmTFDXGEfxLjCEOJcrwvSSp0elGwVbNu9AROu1Vdv2ygEBKgEa8YKwYVVVAzLBR1fZVWM1JoBGpUBE1nX/LwoCJVV1Po//NgxOwfkmJABEvGtFASBruVvnoiCoKg0eBr+Iga+SiIO+JQVg0DRVT4drBVh/sQRGRgGBPkZBWrjlMlQk6RPDAyuSpk54bCMEodDSNA9jgPYmAsCoLBaFgrDgcxwLhTQkNInOCZhRZTxcb2+bNFlW/mpOLMvc+zTs7s9Ozs5pxpwkCFiAMSKEigMCFiBYkUJAgMw8ws040osw+C//NixPgiMlocBGPHJMsp6QMSt2mmiMSqqpg000RiVVVNNNNFVVVVNNNNFVVVVNNNP/////1MQU1FMy4xMDBVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/zYsT/JcJxFAILDPFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=";
let audioCtx = null;
let alertAudio = null;
let orderVoiceAudio = null;
let keepAliveAudio = null;
let chimeWavUrl = "";
let keepAliveWavUrl = "";
let wakeLockEnabled = false;
let wakeLockSentinel = null;
let keepAliveEnabled = false;
let speechTimer = null;

function buildWavDataUrl(durationSec, sampleRate, renderSample) {
  const numSamples = Math.max(1, Math.floor(durationSec * sampleRate));
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (offset, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, renderSample(i / sampleRate)));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return "data:audio/wav;base64," + btoa(bin);
}

function getChimeWavUrl() {
  if (!chimeWavUrl) {
    chimeWavUrl = buildWavDataUrl(0.9, 22050, (t) => {
      let val = 0;
      if (t < 0.35) {
        const env = Math.min(1, t / 0.008) * Math.exp(-t * 9.5);
        val += (0.65 * Math.sin(2 * Math.PI * 880 * t) + 0.25 * Math.sin(2 * Math.PI * 1760 * t)) * env;
      }
      if (t >= 0.22) {
        const dt = t - 0.22;
        const env = Math.min(1, dt / 0.008) * Math.exp(-dt * 5.2);
        val += (0.7 * Math.sin(2 * Math.PI * 1174.66 * dt) + 0.22 * Math.sin(2 * Math.PI * 2349.32 * dt)) * env;
      }
      return val * 0.68;
    });
  }
  return chimeWavUrl;
}

function getKeepAliveWavUrl() {
  if (!keepAliveWavUrl) {
    // -90 dB ultra-quiet PCM loop so mobile browsers treat tab as active audio
    keepAliveWavUrl = buildWavDataUrl(1.0, 8000, (t) => Math.sin(2 * Math.PI * 20 * t) * 0.00004);
  }
  return keepAliveWavUrl;
}

function ensureAudioEngines() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (Ctx && !audioCtx) {
    try { audioCtx = new Ctx(); } catch (e) {}
  }
  if (!alertAudio) {
    alertAudio = new Audio(getChimeWavUrl());
    alertAudio.preload = "auto";
    alertAudio.volume = 1.0;
  }
  if (!orderVoiceAudio && ORDER_ALERT_AUDIO_URL.startsWith("data:audio/")) {
    orderVoiceAudio = new Audio(ORDER_ALERT_AUDIO_URL);
    orderVoiceAudio.preload = "auto";
    orderVoiceAudio.volume = 1.0;
  }
  if (!keepAliveAudio) {
    keepAliveAudio = new Audio(getKeepAliveWavUrl());
    keepAliveAudio.loop = true;
    keepAliveAudio.preload = "auto";
    keepAliveAudio.volume = 0.01;
  }
}

function unlockAudioContext() {
  if (!audioCtx) return;
  try {
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const buffer = audioCtx.createBuffer(1, 1, 22050);
    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(audioCtx.destination);
    src.start(0);
  } catch (e) {}
}

function playWebAudioChime() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try { audioCtx = new Ctx(); } catch (e) { return; }
  }
  try {
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;
    const notes = [
      { freq: 880, start: 0, dur: 0.28 },
      { freq: 1174.66, start: 0.22, dur: 0.45 }
    ];
    notes.forEach(({ freq, start, dur }) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.001, now + start);
      gain.gain.linearRampToValueAtTime(0.45, now + start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    });
  } catch (e) {}
}

function playChimeSound() {
  ensureAudioEngines();
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  if (alertAudio) {
    try {
      alertAudio.currentTime = 0;
      const p = alertAudio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => playWebAudioChime());
      }
      return;
    } catch (e) {}
  }
  playWebAudioChime();
}

function doSpeak(text) {
  if (!("speechSynthesis" in window)) return;
  try {
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-CN";
    utter.pitch = 1.25;
    utter.rate = 1.05;
    const voices = window.speechSynthesis.getVoices();
    const sweetFemale = voices.find(v =>
      v.lang && v.lang.includes("zh") && /Xiaoxiao|Tingting|Mei-Jia|Huihui|Yaoyao|Female|Google 普通话/i.test(v.name)
    ) || voices.find(v => v.lang && v.lang.includes("zh"));
    if (sweetFemale) utter.voice = sweetFemale;
    window.speechSynthesis.speak(utter);
  } catch (e) {}
}

function speakText(text) {
  if (!voiceEnabled || !("speechSynthesis" in window)) return;
  try {
    clearTimeout(speechTimer);
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
      speechTimer = setTimeout(() => doSpeak(text), 120);
    } else {
      doSpeak(text);
    }
  } catch (e) {}
}

function showOrderSystemNotification(newCount, latestOrder) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const title = newCount > 1
      ? `收到 ${newCount} 笔新订单！`
      : `新订单 #${(latestOrder && (latestOrder.order_no || latestOrder.id)) || ""}`;
    const body = latestOrder
      ? `桌号/方式：${latestOrder.table_num || "-"} · 金额：${latestOrder.total_price || 0} ₽`
      : "您有新的订单，请及时查看";
    new Notification(title, {
      body,
      icon: "mascot.png",
      tag: `ymg-order-${(latestOrder && latestOrder.id) || Date.now()}`,
      renotify: true
    });
  } catch (e) {}
}

function playOrderVoiceSound() {
  ensureAudioEngines();
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  if (orderVoiceAudio) {
    try {
      orderVoiceAudio.currentTime = 0;
      const p = orderVoiceAudio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          playChimeSound();
          clearTimeout(speechTimer);
          speechTimer = setTimeout(() => speakText("您有新的订单，请及时查看"), 700);
        });
      }
      return;
    } catch (e) {}
  }
  playChimeSound();
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => speakText("您有新的订单，请及时查看"), 700);
}

function playOrderAlert(newCount = 1, latestOrder = null) {
  if (!voiceEnabled) return;
  playOrderVoiceSound();
  try {
    if (navigator.vibrate) navigator.vibrate([280, 120, 280]);
  } catch (e) {}
  showOrderSystemNotification(newCount, latestOrder);
}

function updateNotifyUI() {
  const btn = document.getElementById("orderMonitorBtn");
  if (!btn) return;
  if (orderMonitorEnabled) {
    btn.textContent = "🔔 后台订单提示：开";
    btn.className = "btn btn-green";
    btn.style.background = "#16a34a";
    btn.style.color = "#fff";
  } else {
    btn.textContent = "🔕 后台订单提示：关";
    btn.className = "btn btn-gray";
    btn.style.background = "";
    btn.style.color = "";
  }
}

async function requestWakeLock(silent = false) {
  if (!("wakeLock" in navigator)) {
    wakeLockEnabled = false;
    updateNotifyUI();
    if (!silent) alert("当前浏览器不支持自动常亮（Wake Lock），建议在手机系统设置中延长熄屏时间或保持屏幕常亮。");
    return false;
  }
  try {
    if (wakeLockSentinel) return true;
    wakeLockSentinel = await navigator.wakeLock.request("screen");
    wakeLockSentinel.addEventListener("release", () => {
      wakeLockSentinel = null;
      updateNotifyUI();
    });
    wakeLockEnabled = true;
    updateNotifyUI();
    return true;
  } catch (e) {
    wakeLockSentinel = null;
    if (!silent) alert("开启屏幕常亮失败，请确保页面处于前台且使用 HTTPS 访问。");
    updateNotifyUI();
    return false;
  }
}

function releaseWakeLock() {
  wakeLockEnabled = false;
  if (wakeLockSentinel) {
    wakeLockSentinel.release().catch(() => {});
    wakeLockSentinel = null;
  }
  updateNotifyUI();
}

async function toggleWakeLock() {
  if (wakeLockEnabled) {
    releaseWakeLock();
  } else {
    wakeLockEnabled = true;
    await requestWakeLock(false);
  }
}

function stopKeepAliveAudio() {
  keepAliveEnabled = false;
  if (keepAliveAudio) {
    try { keepAliveAudio.pause(); } catch (e) {}
  }
  if ("mediaSession" in navigator) {
    try { navigator.mediaSession.playbackState = "none"; } catch (e) {}
  }
  updateNotifyUI();
}

async function toggleKeepAlive() {
  ensureAudioEngines();
  unlockAudioContext();
  if (keepAliveEnabled) {
    stopKeepAliveAudio();
    return;
  }
  try {
    await keepAliveAudio.play();
    keepAliveEnabled = true;
    if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: "杨铭宇黄焖鸡 · 接单监控中",
        artist: "新订单自动响铃提醒",
        album: "商家后台"
      });
      navigator.mediaSession.playbackState = "playing";
    }
    if (!wakeLockEnabled) await requestWakeLock(true);
  } catch (e) {
    keepAliveEnabled = false;
    alert("无法启动后台音频保活，请先点击一次页面任意位置或开启接单提示音。");
  }
  updateNotifyUI();
}

async function startMonitorCapabilities(playTestChime = false) {
  voiceEnabled = true;
  ensureAudioEngines();
  unlockAudioContext();
  if (playTestChime) {
    playOrderVoiceSound();
    doSpeak("");
  }
  if ("Notification" in window && Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
  await requestWakeLock(true);
  if (keepAliveAudio && !keepAliveEnabled) {
    try {
      await keepAliveAudio.play();
      keepAliveEnabled = true;
      if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: "杨铭宇黄焖鸡 · 接单监控中",
          artist: "新订单自动响铃提醒",
          album: "商家后台"
        });
        navigator.mediaSession.playbackState = "playing";
      }
    } catch (e) {
      keepAliveEnabled = false;
    }
  }
  updateNotifyUI();
}

function stopMonitorCapabilities() {
  voiceEnabled = false;
  releaseWakeLock();
  stopKeepAliveAudio();
  updateNotifyUI();
}

async function toggleOrderMonitor() {
  orderMonitorEnabled = !orderMonitorEnabled;
  try { localStorage.setItem(ORDER_MONITOR_KEY, orderMonitorEnabled ? "on" : "off"); } catch (e) {}
  if (orderMonitorEnabled) {
    await startMonitorCapabilities(true);
  } else {
    stopMonitorCapabilities();
  }
}

function bindAutoUnlockOnFirstGesture() {
  if (audioGestureArmed) return;
  audioGestureArmed = true;
  const onGesture = async () => {
    if (!orderMonitorEnabled || !authSession) return;
    await startMonitorCapabilities(false);
    if (keepAliveEnabled) {
      document.removeEventListener("pointerdown", onGesture);
      document.removeEventListener("keydown", onGesture);
    }
  };
  document.addEventListener("pointerdown", onGesture, { passive: true });
  document.addEventListener("keydown", onGesture, { passive: true });
}

bindAutoUnlockOnFirstGesture();
updateNotifyUI();

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && authSession) {
    if (wakeLockEnabled && !wakeLockSentinel) {
      requestWakeLock(true);
    }
    fetchOrders();
  }
});

function checkMoscowRateReminder() {
  if (!voiceEnabled) return;
  // 只提醒有权修改汇率的账号
  if (typeof hasPerm === "function" && !hasPerm("settings_rate_fee")) return;
  const msk = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Moscow" }));
  const h = msk.getHours();
  const m = msk.getMinutes();
  const isSlot1 = (h === 10 && m === 30);
  const isSlot2 = (h === 22 && m === 0);
  if (!isSlot1 && !isSlot2) return;

  const slotKey = `${toDateStr(msk)}-${h}:${m}`;
  if (localStorage.getItem("last_rate_remind") === slotKey) return;
  localStorage.setItem("last_rate_remind", slotKey);
  playChimeSound();
  setTimeout(() => speakText("请确认是否需要修改当前人民币对卢布的汇率"), 700);
}
